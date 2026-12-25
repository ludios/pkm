// The web app in a headless Chrome, against a fresh database and a dev
// server of its own: `pnpm test:e2e`. Needs google-chrome in $PATH, or with
// PKM_E2E_BROWSER=firefox, firefox. With PKM_E2E_SERVER=build, the server is
// instead the one which the last `pnpm build` made.

import { A } from "ayy";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { launch, type Browser, type BrowserContext, type Cookie, type ElementHandle, type HTTPRequest, type KeyInput, type Page } from "puppeteer-core";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { connect } from "../../src/lib/server/db.ts";
import { create_note } from "../../src/lib/server/notes.ts";
import { create_user } from "../../src/lib/server/users.ts";
import { fresh_database_dir, test_database_env } from "../test_db.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));
let server: ChildProcess;
let browser: Browser;
/** The cookie of the session logged in, which each test's browser context starts with */
let session: Cookie[];
/** The test's own browser context, and its page */
let context: BrowserContext | undefined;
let page: Page;
let base: string;
/** Notes made before the tests: a thread of three, and one about PostgreSQL */
const seed: Record<"root" | "middle" | "last" | "postgres", number> = { root: 0, middle: 0, last: 0, postgres: 0 };

/** @returns a TCP port which nothing listens on just now */
async function free_port(): Promise<number> {
	return await new Promise((resolve) => {
		const probe = createServer().listen(0, () => {
			const address = probe.address();
			probe.close(() => resolve(typeof address === "object" && address !== null ? address.port : 0));
		});
	});
}

/** Wait until the dev server answers, for up to a minute */
async function wait_for_server(url: string): Promise<void> {
	const deadline = Date.now() + 60_000;
	while (Date.now() < deadline) {
		try {
			await fetch(url, { redirect: "manual" });
			return;
		} catch {
			await new Promise((resolve) => setTimeout(resolve, 200));
		}
	}
	throw new Error(`no answer from ${url}`);
}

async function ctrl_enter(): Promise<void> {
	await page.keyboard.down("Control");
	await page.keyboard.press("Enter");
	await page.keyboard.up("Control");
}

/** @returns the article of the note with `id` */
async function article(id: number): Promise<ElementHandle> {
	const element = await page.waitForSelector(`#n${id}`);
	return element!;
}

/** Press the button labeled `label` in a note's meta line */
async function act(note: ElementHandle, label: string): Promise<void> {
	for (const button of await note.$$(".meta button")) {
		if (await button.evaluate((b) => b.textContent) === label) {
			await button.click();
			return;
		}
	}
	throw new Error(`no ${label} button`);
}

async function composer_text(): Promise<string> {
	return await page.$eval("[data-main-composer]", (e) => (e as HTMLTextAreaElement).value);
}

/** @returns the status of a request to the API, made from the page, and the note it answered with */
async function api_request(method: "POST" | "PATCH", path: string, input: object): Promise<{ status: number; note: { id: number } | undefined }> {
	return await page.evaluate(async (url, init) => {
		const response = await fetch(url, init);
		return { status: response.status, note: (await response.json() as { note?: { id: number } }).note };
	}, path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
}

/** @returns the id of a note posted from the page */
async function post_note(body: string, parent_id: number | null): Promise<number> {
	return (await api_request("POST", "/api/notes", { body, parent_id })).note!.id;
}

/** Holds back the page's requests which `matches` until the test lets them go on, or fails them */
class HeldRequests {
	/** The page whose requests it holds, which stays its own though a later test has another */
	readonly #page: Page;
	readonly #matches: (request: HTTPRequest) => boolean;
	#held: HTTPRequest[] = [];
	/** How many requests have been held, including those taken */
	#count = 0;
	#holding = true;

	private constructor(on: Page, matches: (request: HTTPRequest) => boolean) {
		this.#page = on;
		this.#matches = matches;
	}

	/** Start holding back the page's requests which `matches`; the others go on as usual */
	static async start(matches: (request: HTTPRequest) => boolean): Promise<HeldRequests> {
		const held = new HeldRequests(page, matches);
		held.#page.on("request", held.#on_request);
		await held.#page.setRequestInterception(true);
		return held;
	}

	#on_request = (request: HTTPRequest): void => {
		if (this.#holding && this.#matches(request)) {
			this.#held.push(request);
			this.#count++;
		} else {
			void request.continue();
		}
	};

	/** Wait until `count` requests have been held in all */
	async until(count: number): Promise<void> {
		while (this.#count < count) {
			await new Promise((resolve) => setTimeout(resolve, 20));
		}
	}

	/** @returns the first request held, for the test to continue or abort */
	take(): HTTPRequest {
		const request = this.#held.shift();
		A(request !== undefined, "no request is held");
		return request;
	}

	/** Let the requests held go on, and hold no more; one which the page gave up on is skipped */
	async release(): Promise<void> {
		this.#holding = false;
		await Promise.all(this.#held.splice(0).map((request) => request.continue().catch(() => {})));
	}

	/** Hold no more; the requests still held go on, as interception ends */
	async stop(): Promise<void> {
		this.#holding = false;
		this.#page.off("request", this.#on_request);
		await this.#page.setRequestInterception(false);
	}
}

/** A note's body, and the notes which reply to it */
type Tree = [body: string, ...replies: Tree[]];

/** Make a thread; returns the ids of its notes by their bodies' first words */
async function make_thread(tree: Tree): Promise<Record<string, number>> {
	const db = connect(1);
	const [owner] = await db`SELECT id::int FROM pkm.users`;
	const ids: Record<string, number> = {};
	const add = async ([body, ...replies]: Tree, parent_id: number | null): Promise<void> => {
		const { id } = await create_note(db, owner!["id"] as number, { body, format: "markdown", parent_id, agent: null });
		ids[/\w+/.exec(body)![0]] = id;
		for (const reply of replies) {
			await add(reply, id);
		}
	};
	await add(tree, null);
	await db.end();
	return ids;
}

/** Open the outline which a note is in */
async function open_outline(id: number, on = page): Promise<void> {
	await on.goto(`${base}/n/${id}?thread=outline`, { waitUntil: "networkidle0" });
}

/** @returns the outline's rows, each indented by its level, "*" before those selected, and the box in brackets */
async function outline_rows(): Promise<string[]> {
	return await page.$$eval("[role=treeitem]", (items) => items.map((item) => {
		const box = item.querySelector("textarea");
		const text = box === null ? item.querySelector(".heading")!.textContent.replace(/\s+/g, " ").trim() : `[${box.value}]`;
		return "\t".repeat(Number((item as HTMLElement).style.getPropertyValue("--level"))) + (item.getAttribute("aria-selected") === "true" ? "*" : "") + text;
	}));
}

/** @returns the outline as the server has it: each entry's body, indented by its level */
async function saved_outline(id: number): Promise<string[]> {
	return await page.evaluate(async (path) => {
		const { entries, notes } = await (await fetch(path)).json() as { entries: { id: number; level: number }[]; notes: { id: number; body: string }[] };
		return entries.map((e) => "\t".repeat(e.level) + (notes.find((n) => n.id === e.id)?.body ?? "DELETED"));
	}, `/api/outline?note=${id}`);
}

/** Press a key with others held, such as "Alt+Shift+ArrowLeft" */
async function press_keys(...chords: string[]): Promise<void> {
	for (const chord of chords) {
		const keys = chord.split("+");
		const last = keys.pop()!;
		for (const key of keys) {
			await page.keyboard.down(key as KeyInput);
		}
		await page.keyboard.press(last as KeyInput);
		for (const key of keys.toReversed()) {
			await page.keyboard.up(key as KeyInput);
		}
	}
}

/** @returns what the line at the bottom of the window says */
async function outline_line(): Promise<string> {
	return await page.$eval("[role=status]", (e) => e.textContent.trim());
}

/** Press the button with this text in the line at the bottom, or under the selected entry */
async function push_button(text: string): Promise<void> {
	const button = await page.evaluateHandle((t) => [...document.querySelectorAll("[role=status] button, .buttons button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === t), text);
	await (button as ElementHandle).click();
}

/** @returns whether a request changes an outline */
function changes_outline(request: HTTPRequest): boolean {
	return request.method() === "POST" && request.url().endsWith("/api/outline");
}

beforeAll(async () => {
	// test_db.ts dropped any other database's libpq environment
	const env = test_database_env(fresh_database_dir());
	Object.assign(process.env, env);
	const db = connect(1);
	const owner = await create_user(db, "tester", "test-password");
	const note = (body: string, parent_id: number | null = null) => create_note(db, owner, { body, format: "markdown", parent_id, agent: null });
	seed.root     = (await note("A thread about gardening")).id;
	seed.middle   = (await note("Tomatoes need sun", seed.root)).id;
	seed.last     = (await note("And water", seed.middle)).id;
	seed.postgres = (await note("PostgreSQL has system versioning with periods")).id;
	await db.end();

	const port = await free_port();
	base = `http://localhost:${port}`;
	// --bypass-lock lets this server start while another `vite dev` runs in
	// this checkout, such as the owner's on :5173 (see docs/handoff.md)
	const [command, args] = process.env["PKM_E2E_SERVER"] === "build"
		? [process.execPath, ["build"]]
		: ["pnpm", ["exec", "vite", "dev", "--port", String(port), "--strictPort", "--bypass-lock"]];
	server = spawn(command, args, {
		cwd:   root,
		// Either server is plain HTTP; only the built one reads PORT and ORIGIN
		env:   { ...process.env, PORT: String(port), ORIGIN: base, PKM_ORIGINS: base, SESSION_COOKIE_SECURE: "0" },
		stdio: "ignore",
	});
	await wait_for_server(`${base}/login`);

	const which = process.env["PKM_E2E_BROWSER"] === "firefox" ? "firefox" : "chrome";
	const executable = execFileSync("which", [which === "chrome" ? "google-chrome" : "firefox"], { encoding: "utf8" }).trim();
	browser = await launch({
		browser:         which,
		executablePath:  executable,
		headless:        true,
		args:            which === "chrome" ? ["--no-sandbox"] : [],
		defaultViewport: { width: 1280, height: 900 },
	});
	const login = await browser.newPage();
	await login.goto(`${base}/login`, { waitUntil: "networkidle0" });
	await login.type("input[name=username]", "tester");
	await login.type("input[name=password]", "test-password");
	await Promise.all([login.waitForNavigation({ waitUntil: "networkidle0" }), login.click("button[type=submit]")]);
	A.eq(new URL(login.url()).pathname, "/");
	session = await browser.cookies();
	await login.close();
}, 120_000);

// A browser context of its own for each test, so that none sees another's
// drafts or requests. Puppeteer can lose track of a request which a
// navigation cut off, such as a lookup of similar notes, and its page then
// never has its network idle again.
beforeEach(async () => {
	context = await browser.createBrowserContext();
	await context.setCookie(...session);
	page = await context.newPage();
});

afterEach(async () => {
	await context?.close();
	context = undefined;
});

afterAll(async () => {
	await browser?.close();
	server?.kill();
});

describe("writing", () => {
	it("posts with Ctrl+Enter and empties the composer and its draft", async () => {
		await page.goto(base, { waitUntil: "networkidle0" });
		await page.keyboard.press("n");
		await page.keyboard.type("a first note\nwith `code`");
		await ctrl_enter();
		await page.waitForFunction(() => document.querySelector("article.note .body")?.textContent?.trim() === "a first note\nwith code");
		// Relative to now, as the clock has started
		expect(await page.$eval("article.note .meta time", (t) => t.textContent)).toBe("now");
		expect(await composer_text()).toBe("");
		expect(await page.evaluate(() => localStorage.getItem("pkm-draft:new"))).toBeNull();
	});

	it("keeps a draft through a reload", async () => {
		await page.goto(base, { waitUntil: "networkidle0" });
		await page.click("[data-main-composer]");
		await page.keyboard.type("half written");
		await page.reload({ waitUntil: "networkidle0" });
		expect(await composer_text()).toBe("half written");
	});

	it("takes the next note while one is on its way, and gives back one which failed", async () => {
		await page.goto(base, { waitUntil: "networkidle0" });
		const draft = async (key: string) => await page.evaluate((k) => localStorage.getItem(`pkm-draft:${k}`), key);
		// Posts wait for the test to let them through, or fail them
		const posts = await HeldRequests.start((request) => request.method() === "POST" && new URL(request.url()).pathname === "/api/notes");
		try {
			await page.click("[data-main-composer]");
			await page.keyboard.type("on its way");
			await ctrl_enter();
			await posts.until(1);
			const first = posts.take();
			await page.keyboard.type("typed meanwhile");
			expect(await composer_text()).toBe("typed meanwhile");
			expect(await draft("new")).toBe("typed meanwhile");
			expect(await draft("new~posting")).toBe("on its way");
			await first.continue();
			await page.waitForFunction(() => document.querySelector("article.note .body")?.textContent?.trim() === "on its way");
			expect(await composer_text()).toBe("typed meanwhile");
			expect(await draft("new~posting")).toBeNull();

			await ctrl_enter();
			await posts.until(2);
			const second = posts.take();
			await page.keyboard.type("and more");
			await second.abort();
			await page.waitForSelector("form.composer .error");
			expect(await composer_text()).toBe("typed meanwhile\n\nand more");
			expect(await draft("new")).toBe("typed meanwhile\n\nand more");
			expect(await draft("new~posting")).toBeNull();
		} finally {
			await posts.stop();
		}
	});

	it("gives back a note which was on its way when the page was left", async () => {
		await page.goto(base, { waitUntil: "networkidle0" });
		// As a reload leaves them while a note is on its way
		await page.evaluate(() => {
			localStorage.setItem("pkm-draft:new~posting", "never arrived");
			localStorage.setItem("pkm-draft:new", "typed meanwhile");
		});
		await page.reload({ waitUntil: "networkidle0" });
		expect(await composer_text()).toBe("never arrived\n\ntyped meanwhile");
		expect(await page.evaluate(() => localStorage.getItem("pkm-draft:new~posting"))).toBeNull();
	});

	it("puts the focus in the box when Post is clicked", async () => {
		await page.goto(base, { waitUntil: "networkidle0" });
		await page.click("[data-main-composer]");
		await page.keyboard.type("posted with a click");
		// From wherever it was
		await page.focus("input.search");
		await page.click("form.composer button[type=submit]");
		await page.waitForFunction(() => document.querySelector("article.note .body")?.textContent?.trim() === "posted with a click");
		await page.keyboard.type("the next");
		expect(await composer_text()).toBe("the next");
	});

	it("keeps what was typed before the page's script ran, ahead of the draft", async () => {
		await page.goto(base, { waitUntil: "networkidle0" });
		await page.evaluate(() => localStorage.setItem("pkm-draft:new", "an older draft"));
		// So that only the page loaded next has a composer to type into
		await page.goto("about:blank");
		// Everything but the page itself waits, so the page isn't hydrated while typing
		const scripts = await HeldRequests.start((request) => request.url() !== `${base}/`);
		try {
			const loaded = page.goto(base, { waitUntil: "networkidle0" });
			await page.waitForSelector("[data-main-composer]");
			await page.focus("[data-main-composer]");
			await page.keyboard.type("typed early");
			await scripts.release();
			await loaded;
		} finally {
			await scripts.stop();
		}
		await page.keyboard.type(", and later");
		expect(await composer_text()).toBe("typed early, and later\n\nan older draft");
		expect(await page.evaluate(() => localStorage.getItem("pkm-draft:new"))).toBe("typed early, and later\n\nan older draft");
	});

	it("embeds a note which QUOTE put in", async () => {
		await page.goto(base, { waitUntil: "networkidle0" });
		await act(await article(seed.postgres), "Quote");
		expect(await composer_text()).toBe(`${base}/n/${seed.postgres}\n`);
		await page.keyboard.type("quoting it");
		await ctrl_enter();
		await page.waitForFunction(() => document.querySelector("article.note .body")?.textContent?.includes("quoting it"));
		const embedded = await page.$eval("article.note .embed", (e) => e.textContent);
		expect(embedded).toContain("PostgreSQL has system versioning");
	});

	it("refers to a note picked after [[", async () => {
		await page.goto(base, { waitUntil: "networkidle0" });
		await page.click("[data-main-composer]");
		await page.keyboard.type("[[tomat");
		await page.waitForSelector(".picker li");
		await page.keyboard.press("Enter");
		expect(await composer_text()).toBe(`${base}/n/${seed.middle}\n`);
	});

	it("says when an edit was overtaken, and saving again wins", async () => {
		await page.goto(base, { waitUntil: "networkidle0" });
		const note = await article(seed.postgres);
		await act(note, "Edit");
		const status = await page.evaluate(async (id) => {
			const response = await fetch(`/api/notes/${id}`, {
				method:  "PATCH",
				headers: { "content-type": "application/json" },
				body:    JSON.stringify({ body: "edited elsewhere", expected_revision: 1 }),
			});
			return response.status;
		}, seed.postgres);
		expect(status).toBe(200);
		await page.keyboard.type(" (mine)");
		await ctrl_enter();
		await page.waitForSelector(`#n${seed.postgres} .composer .error`);
		await ctrl_enter();
		await page.waitForFunction((id) => document.querySelector(`#n${id} .composer`) === null, {}, seed.postgres);
		expect(await page.$eval(`#n${seed.postgres} .body`, (e) => e.textContent?.trim())).toBe("PostgreSQL has system versioning with periods (mine)");
	});

	it("says which notes have a reply or an edit left unsent, and goes on with the edit from where it began", async () => {
		await page.goto(base, { waitUntil: "networkidle0" });
		const { note } = await api_request("POST", "/api/notes", { body: "Basil by the window" });
		A(note !== undefined);
		const id = note.id;
		const labels = () => page.$$eval(`#n${id} .meta button`, (buttons) => buttons.map((b) => b.textContent).join(", "));
		await page.reload({ waitUntil: "networkidle0" });
		await act(await article(id), "Reply");
		await page.keyboard.type("half a reply");
		await page.keyboard.press("Escape");
		await act(await article(id), "Edit");
		await page.keyboard.type(", and parsley");
		await page.keyboard.press("Escape");
		expect(await labels()).toBe("Reply · draft, Quote, Edit · draft, Delete");

		// Changed elsewhere since the edit began
		expect((await api_request("PATCH", `/api/notes/${id}`, { body: "Basil, not mint", expected_revision: 1 })).status).toBe(200);
		await page.reload({ waitUntil: "networkidle0" });
		await page.waitForFunction((shown) => document.querySelector(`#n${shown} .meta`)?.textContent?.includes("Edit · draft"), {}, id);
		await act(await article(id), "Edit · draft");
		expect(await page.$eval(`#n${id} textarea`, (e) => e.value)).toBe("Basil by the window, and parsley");
		await ctrl_enter();
		await page.waitForSelector(`#n${id} .composer .error`);
		await ctrl_enter();
		await page.waitForFunction((shown) => document.querySelector(`#n${shown} .composer`) === null, {}, id);
		expect(await page.$eval(`#n${id} .body`, (e) => e.textContent?.trim())).toBe("Basil by the window, and parsley");
		expect(await labels()).toBe("Reply · draft, Quote, Edit, Delete");

		// Emptying the reply's box leaves no draft
		await act(await article(id), "Reply · draft");
		expect(await page.$eval(`#n${id} textarea`, (e) => e.value)).toBe("half a reply");
		await page.keyboard.down("Control");
		await page.keyboard.press("a");
		await page.keyboard.up("Control");
		await page.keyboard.press("Backspace");
		await page.keyboard.press("Escape");
		expect(await labels()).toBe("Reply, Quote, Edit, Delete");

		// Nor does an edit typed and undone
		await act(await article(id), "Edit");
		await page.keyboard.type("x");
		await page.keyboard.press("Backspace");
		await page.keyboard.press("Escape");
		expect(await labels()).toBe("Reply, Quote, Edit, Delete");
	});

	it("deletes a note once that's confirmed, and not while a reply to it is open", async () => {
		await page.goto(base, { waitUntil: "networkidle0" });
		const id = await post_note("Thin the radishes", null);
		await page.reload({ waitUntil: "networkidle0" });
		await act(await article(id), "Reply");
		expect(await page.$$eval(`#n${id} .meta button:disabled`, (buttons) => buttons.map((b) => b.textContent))).toEqual(["Delete"]);
		await page.keyboard.press("Escape");

		page.once("dialog", (dialog) => void dialog.dismiss());
		await act(await article(id), "Delete");
		expect(await page.$(`#n${id}`)).not.toBeNull();

		page.once("dialog", (dialog) => void dialog.accept());
		await act(await article(id), "Delete");
		await page.waitForFunction((gone) => document.getElementById(`n${gone}`) === null, {}, id);
	});
});

describe("finding", () => {
	it("searches as you type, marks matches, and Escape goes back", async () => {
		await page.goto(base, { waitUntil: "networkidle0" });
		// "/" does nothing until the page is hydrated
		await page.waitForFunction(() => {
			document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true }));
			return document.activeElement?.classList.contains("search");
		});
		await page.keyboard.type("tomat");
		try {
			await page.waitForFunction(() => location.search === "?q=tomat", { timeout: 15_000 });
		} catch (error) {
			// This failed once, under load, and never again; say where things stood
			const state = await page.evaluate(() => ({ focused: document.activeElement?.className, typed: document.querySelector<HTMLInputElement>("input.search")?.value }));
			throw new Error(`no search at ${page.url()}: ${JSON.stringify(state)}`, { cause: error });
		}
		await page.waitForNetworkIdle();
		expect(await page.$$eval("article.note", (e) => e.map((a) => a.id))).toEqual([`n${seed.middle}`]);
		expect(await page.$$eval("mark.hl", (e) => e.map((m) => m.textContent))).toEqual(["Tomat"]);
		await page.keyboard.press("Escape");
		await page.waitForFunction(() => location.search === "");
	});

	it("stays where a search began when Escape comes before the search", async () => {
		await page.goto(`${base}/n/${seed.root}`, { waitUntil: "networkidle0" });
		const searches = await HeldRequests.start((request) => request.url().includes("__data.json"));
		try {
			await page.focus("input.search");
			await page.keyboard.type("tomat");
			await searches.until(1);
			await page.keyboard.press("Escape");
			await searches.release();
			await page.waitForNetworkIdle();
		} finally {
			await searches.stop();
		}
		expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(`/n/${seed.root}`);
		expect(await page.$eval("input.search", (e) => e.value)).toBe("");
	});

	it("goes back to where a search began, though the search was slow", async () => {
		await page.goto(`${base}/n/${seed.root}`, { waitUntil: "networkidle0" });
		const searches = await HeldRequests.start((request) => request.url().includes("__data.json"));
		try {
			await page.focus("input.search");
			await page.keyboard.type("tom");
			await searches.until(1);
			await page.keyboard.type("at");
			await searches.until(2);
			await searches.release();
			await page.waitForFunction(() => location.search === "?q=tomat");
		} finally {
			await searches.stop();
		}
		await Promise.all([page.waitForNavigation({ waitUntil: "networkidle0" }), page.goBack()]);
		expect(new URL(page.url()).pathname).toBe(`/n/${seed.root}`);
	});

	it("shows a search's words in the box before any script runs", async () => {
		await page.goto(base, { waitUntil: "networkidle0" });
		const rendered = await page.evaluate(async () => {
			const html = await (await fetch("/?q=tomat%20-sun")).text();
			return new DOMParser().parseFromString(html, "text/html").querySelector<HTMLInputElement>("input.search")?.value;
		});
		expect(rendered).toBe("tomat -sun");
	});

	it("selects notes with j and k, and opens one with Enter", async () => {
		await page.goto(base, { waitUntil: "networkidle0" });
		await page.keyboard.press("j");
		await page.keyboard.press("j");
		await page.keyboard.press("k");
		const first = await page.$eval("article.note", (e) => e.id);
		expect(await page.$eval("article.note[data-selected]", (e) => e.id)).toBe(first);
		await Promise.all([page.waitForNavigation({ waitUntil: "networkidle0" }), page.keyboard.press("Enter")]);
		expect(new URL(page.url()).pathname).toBe(`/n/${first.slice(1)}`);
	});

	it("lists the keys on ?, and they act on the page only once the list is gone", async () => {
		await page.goto(base, { waitUntil: "networkidle0" });
		// Ctrl+K would select what's in the box
		await page.$eval("input.search", (e) => {
			e.value = "x";
			e.setSelectionRange(0, 0);
		});
		await page.keyboard.press("?");
		await page.waitForSelector("dialog[open]");
		await page.keyboard.press("j");
		await page.keyboard.down("Control");
		await page.keyboard.press("k");
		await page.keyboard.up("Control");
		expect(await page.$("article.note[data-selected]")).toBeNull();
		expect(await page.$eval("input.search", (e) => e.selectionEnd)).toBe(0);
		await page.keyboard.press("?");
		expect(await page.$("dialog[open]")).toBeNull();
		await page.keyboard.press("j");
		expect(await page.$("article.note[data-selected]")).not.toBeNull();

		await page.keyboard.press("?");
		await page.waitForSelector("dialog[open]");
		await page.keyboard.press("Escape");
		await page.waitForSelector("dialog:not([open])");
		await page.keyboard.press("?");
		const box = (await (await page.waitForSelector("dialog[open]"))!.boundingBox())!;
		await page.mouse.click(box.x + 3, box.y + 3);
		expect(await page.$("dialog[open]")).not.toBeNull();
		await page.mouse.click(5, 5);
		await page.waitForSelector("dialog:not([open])");
	});

	it("comes back to the note it showed after another page was loaded", async () => {
		await page.goto(base, { waitUntil: "networkidle0" });
		// More notes than a page has
		await page.evaluate(async () => {
			for (let i = 1; i <= 150; i++) {
				await fetch("/api/notes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body: `filler ${i}`, parent_id: null }) });
			}
		});
		await page.reload({ waitUntil: "networkidle0" });
		while (await page.$$eval("article.note", (e) => e.length) <= 150) {
			await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
			await page.waitForNetworkIdle();
		}
		// A note of the second page, some way into the view
		const shown = await page.$$eval("article.note", (e) => e[130]!.id);
		await page.$eval(`#${shown}`, (e) => e.scrollIntoView({ block: "center" }));
		const top = await page.$eval(`#${shown}`, (e) => e.getBoundingClientRect().top);

		await Promise.all([page.waitForNavigation({ waitUntil: "networkidle0" }), page.$eval(`#${shown} .meta a`, (a) => (a as HTMLElement).click())]);
		await Promise.all([page.waitForNavigation({ waitUntil: "networkidle0" }), page.goBack()]);
		await page.waitForSelector(`#${shown}`);
		await page.waitForNetworkIdle();
		expect(Math.round(await page.$eval(`#${shown}`, (e) => e.getBoundingClientRect().top))).toBe(Math.round(top));
	});

	it("comes back to the top, where a note written meanwhile shows", async () => {
		await page.goto(base, { waitUntil: "networkidle0" });
		const first = await page.$eval("article.note", (e) => e.id);
		await Promise.all([page.waitForNavigation({ waitUntil: "networkidle0" }), page.$eval(`#${first} .meta a`, (a) => (a as HTMLElement).click())]);
		await page.evaluate(async () => {
			await fetch("/api/notes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body: "written meanwhile", parent_id: null }) });
		});
		await Promise.all([page.waitForNavigation({ waitUntil: "networkidle0" }), page.goBack()]);
		await page.waitForNetworkIdle();
		expect(await page.$eval("article.note .body", (e) => e.textContent?.trim())).toBe("written meanwhile");
		expect(await page.evaluate(() => window.scrollY)).toBe(0);
	});
});

describe("threads", () => {
	it("shows the whole thread, and adds a note to it as a reply to its first note", async () => {
		await page.goto(`${base}/n/${seed.middle}`, { waitUntil: "networkidle0" });
		expect(await page.$$eval(".thread article.note", (e) => e.map((a) => a.id))).toEqual([seed.root, seed.middle, seed.last].map((id) => `n${id}`));
		await page.keyboard.press("n");
		await page.keyboard.type("and patience");
		await ctrl_enter();
		await page.waitForFunction(() => document.querySelectorAll(".thread article.note").length === 4);
		await page.reload({ waitUntil: "networkidle0" });
		const notes = await page.$$eval(".thread article.note", (e) => e.map((a) => a.querySelector(".body")?.textContent?.trim()));
		expect(notes.at(-1)).toBe("and patience");
		// In its thread it doesn't say that it replies to the first note, but in the timeline it does
		expect(await page.$$eval(".thread article.note:last-child .context", (e) => e.length)).toBe(0);
		const added = await page.$$eval(".thread article.note", (e) => e.at(-1)!.id);
		await page.goto(base, { waitUntil: "networkidle0" });
		expect(await page.$eval(`#${added} .context`, (a) => a.getAttribute("href"))).toBe(`/n/${seed.root}`);
	});

	it("doesn't take a note for unsent if the page was left before the server answered", async () => {
		const id = (await make_thread(["Thread to leave"]))["Thread"]!;
		await page.goto(`${base}/n/${id}`, { waitUntil: "networkidle0" });
		const posts = await HeldRequests.start((request) => request.method() === "POST" && request.url().endsWith("/api/notes"));
		try {
			await page.keyboard.press("n");
			await page.keyboard.type("Left behind");
			await ctrl_enter();
			await posts.until(1);
			await page.click("header .home");
			await page.waitForSelector(".composer textarea[placeholder^='Write']");
			const answered = page.waitForResponse((response) => response.url().endsWith("/api/notes"));
			await posts.release();
			await answered;
		} finally {
			await posts.stop();
		}
		await page.goto(`${base}/n/${id}`, { waitUntil: "networkidle0" });
		expect(await page.$$eval(".thread article.note .body", (e) => e.map((b) => b.textContent?.trim()))).toEqual(["Thread to leave", "Left behind"]);
		expect(await composer_text()).toBe("");
	});

	it("says where a note went on a page which doesn't show the end of a long thread", async () => {
		const db = connect(1);
		const [log] = await db`INSERT INTO pkm.notes (owner_id, birth_time, format, body) SELECT id, '2020-01-01Z', 'text', 'A long log' FROM pkm.users RETURNING id, owner_id`;
		await db`
			INSERT INTO pkm.notes (owner_id, birth_time, parent_id, format, body)
			SELECT ${log!["owner_id"]}, '2020-01-02Z'::timestamptz + i * '1 minute'::interval, ${log!["id"]}, 'text', 'Entry ' || i FROM generate_series(1, 1005) AS i
		`;
		await db.end();
		const id = log!["id"] as number;
		await page.goto(`${base}/n/${id}`, { waitUntil: "networkidle0" });
		const listed = () => page.$$eval(".thread article.note", (e) => e.length);
		expect(await listed()).toBe(1000);
		await page.keyboard.press("n");
		await page.keyboard.type("Added");
		await ctrl_enter();
		await page.waitForFunction(() => document.querySelector(".thread > .more:last-child")?.textContent?.includes("Posted, after the notes shown"));
		await act(await article(id), "Reply");
		await page.keyboard.type("Replied");
		await ctrl_enter();
		await page.waitForSelector(`#n${id} .replied a`);
		expect(await listed()).toBe(1000);
	});

	it("adds a note being written to the thread of a note like it", async () => {
		// Any page of the app's, to post from
		await page.goto(`${base}/login`, { waitUntil: "networkidle0" });
		const compost = await post_note("Compost", null);
		const worms   = await post_note("Earthworms like eggshells", compost);
		await post_note("And coffee", worms);
		await page.goto(base, { waitUntil: "networkidle0" });
		await page.keyboard.press("n");
		await page.keyboard.type("Crush the eggshells for the earthworms");
		await page.waitForSelector(".similar .ink-link");
		await page.click(".similar .ink-link");
		await page.waitForSelector(".joining");
		// The text kept the focus
		await ctrl_enter();
		await page.waitForFunction(() => document.querySelector("article.note .body")?.textContent?.trim() === "Crush the eggshells for the earthworms");
		expect(await page.$eval("article.note .context", (a) => a.getAttribute("href"))).toBe(`/n/${compost}`);
	});

	it("keeps its place on a reload", async () => {
		// Short enough that the thread scrolls
		await page.setViewport({ width: 1280, height: 300 });
		await page.goto(`${base}/n/${seed.middle}`, { waitUntil: "networkidle0" });
		await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
		const scrolled = await page.evaluate(() => window.scrollY);
		await page.reload({ waitUntil: "networkidle0" });
		// Within a pixel: the bottom of a page of fractional height is rounded either way
		expect(Math.abs(await page.evaluate(() => window.scrollY) - scrolled)).toBeLessThanOrEqual(1);
	});

	it("scrolls to the note it's about, but not again when a note is deleted", async () => {
		// Short enough that the thread scrolls
		await page.setViewport({ width: 1280, height: 300 });
		await page.goto(`${base}/n/${seed.root}`, { waitUntil: "networkidle0" });
		await Promise.all([page.waitForNavigation({ waitUntil: "networkidle0" }), page.$eval(`#n${seed.last} .meta a`, (a) => (a as HTMLElement).click())]);
		expect(await page.$eval(`#n${seed.last}`, (e) => e.getBoundingClientRect().top)).toBeLessThan(100);
		const at_note = await page.evaluate(() => window.scrollY);

		await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
		const patience = await page.$$eval(".thread article.note", (e) => e.at(-1)!.id);
		page.once("dialog", (dialog) => void dialog.accept());
		await act((await page.$(`#${patience}`))!, "Delete");
		await page.waitForFunction((id) => document.getElementById(id) === null, {}, patience);
		await page.waitForNetworkIdle();
		expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(at_note);
	});

	it("keeps a deleted note's replies under it, until none is left", async () => {
		// Any page of the app's, to post from
		await page.goto(`${base}/login`, { waitUntil: "networkidle0" });
		const peas   = await post_note("Sow the peas", null);
		const when   = await post_note("In March?", peas);
		const answer = await post_note("Once the soil can be worked", when);
		/** @returns the thread's notes as shown: their ids, how many notes each is nested under, and whether it's deleted */
		const shown = () => page.$$eval(".thread article.note", (e) => e.map((a) => [
			Number(a.id.slice(1)),
			Number(a.style.getPropertyValue("--depth")),
			a.querySelector(".deleted") !== null,
		]));
		await page.goto(`${base}/n/${when}?thread=nest`, { waitUntil: "networkidle0" });

		page.once("dialog", (dialog) => void dialog.accept());
		await act(await article(when), "Delete");
		await page.waitForSelector(`#n${when} .deleted`);
		expect(await shown()).toEqual([[peas, 0, false], [when, 1, true], [answer, 2, false]]);
		expect(await page.title()).toBe("Deleted note · pkm");

		await page.goto(base, { waitUntil: "networkidle0" });
		expect(await page.$(`#n${when}`)).toBeNull();
		expect(await page.$eval(`#n${answer} .context`, (a) => [a.textContent, a.getAttribute("href")])).toEqual(["↳ replying to a deleted note", `/n/${when}`]);

		// With no note below it, the deleted note's page goes up to the note above
		await page.goto(`${base}/n/${when}?thread=nest`, { waitUntil: "networkidle0" });
		page.once("dialog", (dialog) => void dialog.accept());
		await act(await article(answer), "Delete");
		await page.waitForFunction((path) => location.pathname === path, {}, `/n/${peas}`);
		await page.waitForNetworkIdle();
		expect(page.url()).toBe(`${base}/n/${peas}?thread=nest`);
		expect(await shown()).toEqual([[peas, 0, false]]);
	});

	it("nests each reply under its parent when asked, from note to note", async () => {
		// Any page of the app's, to post from
		await page.goto(`${base}/login`, { waitUntil: "networkidle0" });
		const beans = await post_note("Where to plant the beans", null);
		const sun   = await post_note("By the fence, for the sun", beans);
		const shade = await post_note("Under the apple tree", beans);
		const pole  = await post_note("With a pole to climb", sun);
		/** @returns the thread's notes as shown: their ids, how far in from the thread's edge each one's text starts, and whether it says what it replies to */
		const shown = () => page.$$eval(".thread article.note", (e) => e.map((a) => [
			Number(a.id.slice(1)),
			a.querySelector(".body")!.getBoundingClientRect().left - a.parentElement!.getBoundingClientRect().left - parseFloat(getComputedStyle(a.parentElement!).paddingLeft),
			a.querySelector(".context") !== null,
		]));

		await page.goto(`${base}/n/${beans}`, { waitUntil: "networkidle0" });
		// Only the last replies to neither the first note nor the note before it
		expect(await shown()).toEqual([[beans, 0, false], [sun, 0, false], [shade, 0, false], [pole, 0, true]]);

		await Promise.all([page.waitForNavigation({ waitUntil: "networkidle0" }), page.$eval(".layout a", (a) => (a as HTMLElement).click())]);
		expect(new URL(page.url()).search).toBe("?thread=nest");
		expect(await shown()).toEqual([[beans, 0, false], [sun, 16, false], [pole, 32, false], [shade, 16, false]]);

		// Its notes' links keep them nested
		await Promise.all([page.waitForNavigation({ waitUntil: "networkidle0" }), page.$eval(`#n${pole} .meta a`, (a) => (a as HTMLElement).click())]);
		expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(`/n/${pole}?thread=nest`);
		expect((await shown()).map(([id]) => id)).toEqual([beans, sun, pole, shade]);

		// A note added to the thread goes under its first note, below the rest
		await page.keyboard.press("n");
		await page.keyboard.type("Beans like it warm");
		await ctrl_enter();
		await page.waitForFunction(() => document.querySelectorAll(".thread article.note").length === 5);
		const [warm, indent] = (await shown())[4]!;
		expect(indent).toBe(16);
		// A reply goes under the note it was written at
		await act(await article(sun), "Reply");
		await page.keyboard.type("Facing south");
		await ctrl_enter();
		await page.waitForFunction(() => document.querySelectorAll(".thread article.note").length === 6);
		expect(await page.$$(".thread .more")).toHaveLength(0);
		const [south] = (await shown())[3]!;

		// Switching keeps the page where it was, rather than going to the note it's about
		await page.setViewport({ width: 1280, height: 300 });
		await page.evaluate(() => window.scrollTo(0, 0));
		await Promise.all([page.waitForNavigation({ waitUntil: "networkidle0" }), page.$eval(".layout a", (a) => (a as HTMLElement).click())]);
		expect(new URL(page.url()).search).toBe("?thread=flat");
		expect((await shown()).map(([id]) => id)).toEqual([beans, sun, shade, pole, warm, south]);
		expect(await page.evaluate(() => window.scrollY)).toBe(0);
	});

	it("adds a note to a thread whose first note is deleted, and says where it went", async () => {
		// Any page of the app's, to post from
		await page.goto(`${base}/login`, { waitUntil: "networkidle0" });
		const herbs = await post_note("Herbs for the windowsill", null);
		const basil = await post_note("Basil", herbs);
		const thyme = await post_note("Thyme", herbs);
		await page.goto(`${base}/n/${herbs}?thread=nest`, { waitUntil: "networkidle0" });
		page.once("dialog", (dialog) => void dialog.accept());
		await act(await article(herbs), "Delete");
		await page.waitForSelector(`#n${herbs} .deleted`);
		await page.waitForNetworkIdle();

		await page.keyboard.press("n");
		await page.keyboard.type("Not too much water");
		await ctrl_enter();
		await page.waitForFunction(() => document.querySelectorAll(".thread article.note").length === 4);
		const ids = await page.$$eval(".thread article.note", (e) => e.map((a) => Number(a.id.slice(1))));
		const water = ids[2]!;
		expect(ids).toEqual([herbs, basil, water, thyme]);
		expect(await page.$eval(".thread .more a", (a) => a.getAttribute("href"))).toBe(`#n${water}`);
	});

	it("scrolls a thread nested deep sideways, rather than its notes getting narrow or the page scrolling", async () => {
		await page.setViewport({ width: 375, height: 700 });
		// Any page of the app's, to post from
		await page.goto(`${base}/login`, { waitUntil: "networkidle0" });
		const chain = [await post_note("Day 1 of the seedlings", null)];
		for (let day = 2; day <= 30; day++) {
			chain.push(await post_note(`Day ${day}`, chain.at(-1)!));
		}
		await page.goto(`${base}/n/${chain.at(-1)}?thread=nest`, { waitUntil: "networkidle0" });
		expect(await page.$eval(`#n${chain.at(-2)} .body`, (b) => b.getBoundingClientRect().width)).toBeGreaterThanOrEqual(256);
		expect(await page.$eval(".thread", (t) => t.scrollWidth > t.clientWidth)).toBe(true);
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
		// The note it's about is in sight across too
		const { left, right } = await page.$eval(`#n${chain.at(-1)}`, (a) => a.getBoundingClientRect().toJSON() as DOMRect);
		expect(left).toBeGreaterThanOrEqual(0);
		expect(right).toBeLessThanOrEqual(375);
	});
});

describe("outline", () => {
	it("grows from one note, and shows the same tree and folds after a reload", async () => {
		const ids = await make_thread(["Trip"]);
		const id = ids["Trip"]!;
		await page.goto(`${base}/n/${id}`, { waitUntil: "networkidle0" });
		await page.click(".layout a[href='?thread=outline']");
		await page.waitForSelector("[role=tree]:focus");
		await press_keys("Control+Enter");
		await page.keyboard.type("Pack");
		await press_keys("Control+Enter");
		await page.keyboard.type("tent");
		await press_keys("Alt+ArrowRight", "Alt+Enter");
		await page.keyboard.type("stove\n\nand gas");
		// Under the entry above it, then beside that one, then up a level
		await press_keys("Control+Enter", "Tab", "Tab", "Tab");
		await page.keyboard.type("Book");
		await press_keys("Escape");
		expect(await outline_rows()).toEqual(["Trip", "\tPack", "\t\ttent", "\t\tstove", "\t*Book"]);
		await expect.poll(() => saved_outline(id)).toEqual(["Trip", "\tPack", "\t\ttent", "\t\tstove\n\nand gas", "\tBook"]);
		await press_keys("k", "u", "Tab");
		await page.reload({ waitUntil: "networkidle0" });
		expect(await outline_rows()).toEqual(["Trip", "\t*Pack …", "\tBook"]);
		await press_keys("Tab");
		expect(await outline_rows()).toEqual(["Trip", "\t*Pack", "\t\ttent", "\t\tstove …", "\tBook"]);
	});

	it("keeps the focus and the caret when the entry being edited moves, and goes on to the next one with the arrows", async () => {
		const ids = await make_thread(["Colors", ["red"], ["green"], ["blue"]]);
		await open_outline(ids["green"]!);
		await press_keys("Enter", "Home");
		await page.keyboard.type("light ");
		for (const chord of ["Alt+ArrowDown", "Alt+ArrowUp", "Alt+ArrowUp"]) {
			await press_keys(chord);
			expect(await page.$eval("textarea", (t) => [document.activeElement === t, t.selectionStart])).toEqual([true, 6]);
		}
		// To the end of the last line, and then, as it can't go further, to the next entry
		await press_keys("ArrowDown");
		await page.waitForFunction(() => document.querySelector("textarea")?.selectionStart === "light green".length);
		await press_keys("ArrowDown");
		await page.waitForFunction(() => document.querySelector("textarea")?.value === "red");
		await page.keyboard.type("dark ");
		await press_keys("Escape");
		expect(await outline_rows()).toEqual(["Colors", "\tlight green", "\t*dark red", "\tblue"]);
		await expect.poll(() => saved_outline(ids["Colors"]!)).toEqual(["Colors", "\tlight green", "\tdark red", "\tblue"]);
	});

	it("sets a TODO state with t and a second key, once, however long they're held", async () => {
		const ids = await make_thread(["Chores", ["Sweep\n\nthe porch", ["corners"]], ["Dust"]]);
		await open_outline(ids["Sweep"]!);
		await page.keyboard.down("t");
		await page.keyboard.down("t");
		expect(await outline_line()).toBe("t Todod Donec CanceledSpace None");
		await page.keyboard.up("t");
		await page.keyboard.down("c");
		await page.keyboard.down("c");
		await page.keyboard.down("c");
		await page.keyboard.up("c");
		expect(await outline_rows()).toEqual(["Chores", "\t*CANCELED Sweep", "\t\tcorners", "\tDust"]);
		// Any other key ends the wait, and does nothing else
		await press_keys("t", "n");
		expect(await outline_line()).toBe("");
		expect(await outline_rows()).toEqual(["Chores", "\t*CANCELED Sweep", "\t\tcorners", "\tDust"]);
		await press_keys("t", "t", "Shift+ArrowRight", "t", "Space");
		expect(await page.evaluate(() => window.scrollY)).toBe(0);
		await expect.poll(() => saved_outline(ids["Chores"]!)).toEqual(["Chores", "\tSweep\n\nthe porch", "\t\tcorners", "\tDust"]);
		const db = connect(1);
		expect((await db`SELECT revision FROM pkm.notes WHERE id = ${ids["Sweep"]!}`)[0]!["revision"]).toBe(5);
		await db.end();
	});

	it("doesn't go Back on Alt+← when the entry can't be promoted, and says why", async () => {
		const ids = await make_thread(["Plan", ["step"]]);
		await page.goto(base, { waitUntil: "networkidle0" });
		await open_outline(ids["step"]!);
		await press_keys("Alt+ArrowLeft");
		expect(await outline_line()).toBe("Already at the highest level.");
		expect(new URL(page.url()).pathname).toBe(`/n/${ids["step"]}`);
	});

	it("takes back a split which is left empty, and one which is erased", async () => {
		const ids = await make_thread(["Lists", ["milk and eggs"]]);
		await open_outline(ids["milk"]!);
		await press_keys("Enter", "Home");
		for (let i = 0; i < 4; i++) {
			await press_keys("ArrowRight");
		}
		await press_keys("Alt+Enter");
		expect(await outline_rows()).toEqual(["Lists", "\tmilk", "\t*[and eggs]"]);
		await press_keys("Control+a", "Backspace", "Backspace");
		expect(await outline_rows()).toEqual(["Lists", "\t*[milk and eggs]"]);
		await press_keys("Alt+Enter");
		await page.keyboard.type("more");
		await press_keys("Control+a", "Backspace", "Escape");
		expect(await outline_rows()).toEqual(["Lists", "\t*milk and eggs"]);
		await page.waitForNetworkIdle();
		expect(await saved_outline(ids["Lists"]!)).toEqual(["Lists", "\tmilk and eggs"]);
	});

	it("stops when a change never arrives, and sends it again", async () => {
		const ids = await make_thread(["Shelf", ["a"], ["b"], ["c"]]);
		await open_outline(ids["a"]!);
		const changes = await HeldRequests.start(changes_outline);
		try {
			await press_keys("Alt+ArrowDown", "Alt+ArrowDown");
			await changes.until(1);
			// The first is never sent
			await changes.take().abort();
			await page.waitForFunction(() => document.querySelector("[role=status]")?.textContent?.includes("didn't answer"));
			await press_keys("Alt+ArrowUp");
			expect(await outline_rows()).toEqual(["Shelf", "\tb", "\tc", "\t*a"]);
			await changes.release();
			await push_button("Try again");
			await expect.poll(() => saved_outline(ids["Shelf"]!)).toEqual(["Shelf", "\tb", "\tc", "\ta"]);
			expect(await outline_line()).toBe("");
		} finally {
			await changes.stop();
		}
	});

	it("loads the outline again if another tab changed it, with what was typed as a draft", async () => {
		const ids = await make_thread(["Shared", ["mine"], ["theirs"]]);
		await open_outline(ids["mine"]!);
		const other = await context!.newPage();
		await open_outline(ids["mine"]!, other);
		await other.keyboard.press("Enter");
		await other.keyboard.type(", from the other tab");
		await other.keyboard.press("Escape");
		await other.waitForNetworkIdle();
		await page.bringToFront();
		await press_keys("Enter");
		await page.keyboard.type(", changed here");
		await press_keys("Escape");
		await page.waitForFunction(() => document.querySelector("[role=status]")?.textContent?.includes("loaded again"));
		expect(await outline_rows()).toEqual(["Shared", "\t*mine, from the other tab draft", "\ttheirs"]);
		await press_keys("Enter");
		expect(await outline_rows()).toEqual(["Shared", "\t*[mine, changed here]", "\ttheirs"]);
		await press_keys("Tab");
		expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Replace");
		await press_keys("Enter", "Escape");
		await expect.poll(() => saved_outline(ids["Shared"]!)).toEqual(["Shared", "\tmine, changed here", "\ttheirs"]);
	});

	it("saves an entry when something else on the page is clicked, before a link is followed", async () => {
		const ids = await make_thread(["Notes", ["draft"]]);
		await open_outline(ids["draft"]!);
		const changes = await HeldRequests.start(changes_outline);
		try {
			await press_keys("Enter");
			await page.keyboard.type(", done");
			await page.click(".layout a[href='?thread=flat']");
			await changes.until(1);
			expect(await page.$("[role=tree]")).not.toBeNull();
			await changes.release();
			await page.waitForSelector(".thread");
		} finally {
			await changes.stop();
		}
		expect(await page.$$eval(".thread article.note .body", (e) => e.map((b) => b.textContent.trim()))).toEqual(["Notes", "draft, done"]);
	});

	it("saves an entry before `o` opens its page, and stays if the server refuses it", async () => {
		const ids = await make_thread(["Recipes", ["bread"]]);
		await open_outline(ids["bread"]!);
		const changes = await HeldRequests.start(changes_outline);
		try {
			await press_keys("Enter");
			await page.keyboard.type(", rye");
			await press_keys("Escape", "o");
			await changes.until(1);
			expect(await page.$("[role=tree]")).not.toBeNull();
			await changes.release();
			await page.waitForSelector(".thread");
		} finally {
			await changes.stop();
		}
		expect(await page.$$eval(".thread article.note .body", (e) => e.map((b) => b.textContent.trim()))).toEqual(["Recipes", "bread, rye"]);
		await open_outline(ids["bread"]!);
		await api_request("PATCH", `/api/notes/${ids["bread"]}`, { body: "cake", expected_revision: 2 });
		await press_keys("Enter");
		await page.keyboard.type("!");
		await press_keys("Escape", "o");
		await page.waitForFunction(() => document.querySelector("[role=status]")?.textContent?.includes("loaded again"));
		expect(await outline_rows()).toEqual(["Recipes", "\t*cake draft"]);
	});

	it("leaves an entry with the Escape after the one which closes the list of notes", async () => {
		const ids = await make_thread(["Zucchini", ["one"]]);
		await open_outline(ids["one"]!);
		await press_keys("Enter");
		await page.keyboard.type(" [[Zucch");
		await page.waitForSelector(".picker");
		await press_keys("Escape");
		// Longer than it waits before it looks for notes
		await new Promise((resolve) => setTimeout(resolve, 400));
		expect(await page.$(".picker")).toBeNull();
		await press_keys("Escape");
		expect(await outline_rows()).toEqual(["Zucchini", "\t*one [[Zucch"]);
	});

	it("takes keys after some text was selected with the mouse", async () => {
		const ids = await make_thread(["Words", ["one\n\nsome text"], ["two"]]);
		await open_outline(ids["one"]!);
		await page.click(`#entry${ids["one"]} .text p`, { count: 2 });
		expect(await page.evaluate(() => getSelection()?.type)).toBe("Range");
		await press_keys("ArrowDown", "Alt+ArrowUp");
		expect(await outline_rows()).toEqual(["Words", "\t*two", "\tone"]);
	});

	it("keeps what can be undone when a note which quotes it is deleted", async () => {
		const ids = await make_thread(["Quoted", ["first"], ["second"]]);
		const quoting = await make_thread([`Quoting ${base}/n/${ids["first"]}`]);
		await open_outline(ids["first"]!);
		await press_keys("Alt+ArrowDown");
		page.on("dialog", (dialog) => void dialog.accept());
		await act(await article(quoting["Quoting"]!), "Delete");
		await page.waitForFunction((id) => document.getElementById(`n${id}`) === null, {}, quoting["Quoting"]!);
		await press_keys("n", "Control+z");
		expect(await outline_rows()).toEqual(["Quoted", "\t*first", "\tsecond"]);
	});

	it("brings back a new entry which was being typed when the page was reloaded", async () => {
		const ids = await make_thread(["Story", ["one"], ["two"]]);
		await open_outline(ids["one"]!);
		await press_keys("i");
		await page.keyboard.type("half");
		await page.reload({ waitUntil: "networkidle0" });
		expect(await outline_rows()).toEqual(["Story", "\tone", "\t*[half]", "\ttwo"]);
		await page.keyboard.type(" done");
		await press_keys("Escape");
		await expect.poll(() => saved_outline(ids["Story"]!)).toEqual(["Story", "\tone", "\thalf done", "\ttwo"]);
	});

	it("selects with a click, edits with another, and has buttons for what a phone has no keys for", async () => {
		const ids = await make_thread(["Menu", ["soup"], ["salad"]]);
		await open_outline(ids["Menu"]!);
		const heading = (id: number) => page.click(`#entry${id} .heading`);
		await heading(ids["salad"]!);
		await push_button("Demote");
		await push_button("Undo");
		await push_button("Move up");
		expect(await outline_rows()).toEqual(["Menu", "\t*salad", "\tsoup"]);
		await heading(ids["salad"]!);
		await page.keyboard.type(" with");
		await push_button("Todo");
		await push_button("d Done");
		await page.keyboard.type(" bread");
		await push_button("New");
		await page.keyboard.type("cake");
		await push_button("Move down");
		await heading(ids["soup"]!);
		expect(await outline_rows()).toEqual(["Menu", "\tDONE salad with bread", "\t*soup", "\tcake"]);
		await push_button("Delete");
		expect(await outline_line()).toBe("Deleted 1 entry. Undo");
		expect(await outline_rows()).toEqual(["Menu", "\tDONE salad with bread", "\t*cake"]);
		await expect.poll(() => saved_outline(ids["Menu"]!)).toEqual(["Menu", "\tDONE salad with bread", "\tcake"]);
	});

	it("goes on at the root's page when the page's own note is deleted", async () => {
		const ids = await make_thread(["Keep", ["drop"]]);
		await open_outline(ids["drop"]!);
		await press_keys("Delete");
		await page.waitForFunction((path) => location.pathname === path, {}, `/n/${ids["Keep"]}`);
		await page.waitForNetworkIdle();
		await page.reload({ waitUntil: "networkidle0" });
		expect(await outline_rows()).toEqual(["*Keep"]);
	});

	it("comes back to the entry whose page was opened", async () => {
		const ids = await make_thread(["Atlas", ["Europe", ["Alps"]], ["Asia"]]);
		await open_outline(ids["Atlas"]!);
		await press_keys("n", "n", "o");
		await page.waitForFunction((path) => location.pathname === path, {}, `/n/${ids["Alps"]}`);
		await page.waitForSelector(".thread");
		await page.goBack();
		await page.waitForSelector("[role=tree]:focus");
		expect(await outline_rows()).toEqual(["Atlas", "\tEurope", "\t\t*Alps", "\tAsia"]);
		// A note which the page is about can be folded away, and stays so
		await open_outline(ids["Alps"]!);
		await press_keys("u", "Tab", "n");
		await page.reload({ waitUntil: "networkidle0" });
		expect(await outline_rows()).toEqual(["Atlas", "\tEurope …", "\t*Asia"]);
	});

	it("puts a quoted note into the entry being edited, or into a new one at the end", async () => {
		const ids = await make_thread(["Sources", ["first"], ["second"]]);
		const quoting = await make_thread([`Quotes ${base}/n/${ids["first"]}`]);
		const url = `${base}/n/${quoting["Quotes"]}`;
		await open_outline(ids["first"]!);
		await act(await article(quoting["Quotes"]!), "Quote");
		expect(await outline_rows()).toEqual(["Sources", "\tfirst", "\tsecond", `\t*[${url}]`]);
		await press_keys("Escape", "f", "k", "Enter");
		await act(await article(quoting["Quotes"]!), "Quote");
		expect(await outline_rows()).toEqual(["Sources", "\tfirst", `\t*[second\n${url}\n]`, `\t${url}`]);
	});

	it("shows a thread which is too long for it as before, and says so", async () => {
		const db = connect(1);
		const [log] = await db`INSERT INTO pkm.notes (owner_id, format, body) SELECT id, 'text', 'A longer log' FROM pkm.users RETURNING id, owner_id`;
		await db`INSERT INTO pkm.notes (owner_id, parent_id, format, body) SELECT ${log!["owner_id"]}, ${log!["id"]}, 'text', 'Entry ' || i FROM generate_series(1, 5000) AS i`;
		await db.end();
		await open_outline(log!["id"] as number);
		expect(await page.$eval("main > .error", (e) => e.textContent)).toContain("This thread has 5001 notes");
		expect(await page.$$eval(".thread article.note", (e) => e.length)).toBe(1000);
	});
});

describe("revisions", () => {
	it("shows what each edit changed, or the revision rendered, from EDITED", async () => {
		await page.goto(base, { waitUntil: "networkidle0" });
		const { note } = await api_request("POST", "/api/notes", { body: "Plant out on **Tuesday**" });
		A(note !== undefined);
		const id = note.id;
		expect((await api_request("PATCH", `/api/notes/${id}`, { body: "Plant out on **Thursday**", expected_revision: 1 })).status).toBe(200);
		await page.reload({ waitUntil: "networkidle0" });
		await Promise.all([
			page.waitForNavigation({ waitUntil: "networkidle0" }),
			page.$eval(`#n${id} .meta a[href$="/revisions"]`, (a) => (a as HTMLElement).click()),
		]);
		expect(new URL(page.url()).pathname).toBe(`/n/${id}/revisions`);
		const marked = (tag: string) => page.$$eval(`.revision ${tag}`, (e) => e.map((m) => m.textContent));
		expect(await marked("ins")).toEqual(["Thursday"]);
		expect(await marked("del")).toEqual(["Tuesday"]);
		expect(await page.$$eval(".revision .diff", (e) => e.map((d) => d.textContent))).toEqual([
			"Plant out on **TuesdayThursday**",
			"Plant out on **Tuesday**",
		]);

		await page.$eval(".revision .meta button", (b) => (b as HTMLElement).click());
		await page.waitForSelector(".revision .body strong");
		expect(await page.$eval(".revision .body strong", (e) => e.textContent)).toBe("Thursday");
	});
});

describe("logging in", () => {
	it("keeps the username after a failed login, goes on to where it was headed, and logs out, ending the session", async () => {
		// Without the session which the other tests share, so that logging out ends only this one
		const anon = await browser.createBrowserContext();
		try {
			const visitor = await anon.newPage();
			await visitor.goto(`${base}/n/${seed.root}`, { waitUntil: "networkidle0" });
			expect(new URL(visitor.url()).pathname).toBe("/login");
			const submit = () => Promise.all([visitor.waitForNavigation({ waitUntil: "networkidle0" }), visitor.click("button[type=submit]")]);

			for (const [username, password] of [["tester", "wrong-password"], ["nobody", "test-password"]] as const) {
				await visitor.$eval("input[name=username]", (input) => input.value = "");
				await visitor.type("input[name=username]", username);
				await visitor.type("input[name=password]", password);
				await submit();
				expect(await visitor.$eval(".error", (p) => p.textContent)).toBe("That username and password don't match.");
				expect(await visitor.$eval("input[name=username]", (input) => input.value)).toBe(username);
			}

			await visitor.$eval("input[name=username]", (input) => input.value = "TESTER");
			await visitor.type("input[name=password]", "test-password");
			await submit();
			expect(new URL(visitor.url()).pathname).toBe(`/n/${seed.root}`);

			const logged_in = await anon.cookies();
			await Promise.all([visitor.waitForNavigation({ waitUntil: "networkidle0" }), visitor.click("form[action='/logout'] button")]);
			expect(new URL(visitor.url()).pathname).toBe("/login");
			await visitor.goto(base, { waitUntil: "networkidle0" });
			expect(new URL(visitor.url()).pathname).toBe("/login");
			// The cookie from before is no good either: logging out deleted its session, not only the cookie
			await anon.setCookie(...logged_in);
			await visitor.goto(base, { waitUntil: "networkidle0" });
			expect(new URL(visitor.url()).pathname).toBe("/login");
		} finally {
			await anon.close();
		}
	});

	it("answers 503, with Retry-After, to logins beyond those which cookied checks or keeps waiting", async () => {
		// More than cookied checks at once and keeps waiting (2 and 8, in cookied 6): a
		// check takes only ~30 ms, so it takes many at once for some to find no room
		const logins = 40;
		const responses = await Promise.all(Array.from({ length: logins }, () => fetch(`${base}/login`, {
			method:  "POST",
			headers: { origin: base, accept: "text/html" },
			body:    new URLSearchParams({ username: "nobody", password: "test-password" }),
		})));
		const htmls = await Promise.all(responses.map((r) => r.text()));
		const refused = responses.map((r, i) => ({ status: r.status, retry_after: r.headers.get("retry-after"), html: htmls[i]! })).filter((r) => r.status === 503);
		expect(refused.length).toBeGreaterThan(0);
		for (const { retry_after, html } of refused) {
			expect(retry_after).toBe("1");
			expect(html).toContain("Too many logins are being tried at once. Try again in a moment.");
		}
		expect(responses.map((r) => r.status).filter((status) => status !== 503)).toEqual(Array(logins - refused.length).fill(400));
	});
});
