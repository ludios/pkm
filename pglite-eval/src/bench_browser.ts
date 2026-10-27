// Model-output: Claude Opus 5.5

// Builds web/, serves it as a static host would, and runs it in headless
// Chrome and Firefox: for each kind of browser storage, a first visit in a
// new profile, which downloads everything and creates the database, then a
// return visit after restarting the browser. Prints what was downloaded and
// how long each step took.
//
// Usage: node src/bench_browser.ts [note count, default 5000] [only]
//
// where `only` is a regular expression which picks the runs by browser and
// storage, e.g. "firefox idb".

import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import zlib from "node:zlib";
import { A } from "ayy";
import puppeteer, { type SupportedBrowser } from "puppeteer-core";
import { build } from "vite";
import type { PageResult } from "../web/main.ts";
import type { Timing } from "./workload.ts";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));

const content_types: Record<string, string> = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript",
	".wasm": "application/wasm",
	".data": "application/octet-stream",
	".gz": "application/gzip",
};

/** A response the server sent */
type Sent = { path: string; raw_bytes: number; sent_bytes: number };

/**
 * Serves dist/ as a static host would: Vite's content-hashed assets cached
 * for a year, and precompressed with brotli unless already compressed.
 */
class Site {
	readonly server = http.createServer((request, response) => this.respond(request, response));
	/** Responses since the last `take_sent` */
	private sent: Sent[] = [];
	/** The brotli-compressed contents of each file in dist/ which isn't already compressed */
	private brotli = new Map<string, Buffer>();

	/** @returns the origin to load the site from, once every file is compressed */
	async listen(): Promise<string> {
		const brotli = promisify(zlib.brotliCompress);
		const files = (fs.readdirSync(dist, { recursive: true }) as string[])
			.map((relative) => path.join(dist, relative))
			.filter((file) => path.extname(file) !== ".gz" && fs.statSync(file).isFile());
		await Promise.all(files.map(async (file) => {
			const compressed = await brotli(fs.readFileSync(file), { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } });
			this.brotli.set(file, compressed);
		}));

		await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
		return `http://localhost:${(this.server.address() as AddressInfo).port}`;
	}

	/** @returns the responses since the last call */
	take_sent(): Sent[] {
		const sent = this.sent;
		this.sent = [];
		return sent;
	}

	private respond(request: http.IncomingMessage, response: http.ServerResponse): void {
		const url_path = new URL(request.url!, "http://localhost").pathname;
		const relative = url_path === "/" ? "index.html" : decodeURIComponent(url_path.slice(1));
		const file = path.join(dist, relative);
		if (!file.startsWith(dist) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
			response.writeHead(404).end();
			return;
		}

		const ext = path.extname(file);
		const raw = fs.readFileSync(file);
		let body: Buffer = raw;
		response.setHeader("Content-Type", content_types[ext] ?? "application/octet-stream");
		response.setHeader("Cache-Control", relative === "index.html" ? "no-cache" : "public, max-age=31536000, immutable");
		response.setHeader("Vary", "Accept-Encoding");
		const compressed = this.brotli.get(file);
		if (compressed && /\bbr\b/.test(request.headers["accept-encoding"] ?? "")) {
			body = compressed;
			response.setHeader("Content-Encoding", "br");
		}
		response.setHeader("Content-Length", body.length);
		response.end(body);
		this.sent.push({ path: relative, raw_bytes: raw.length, sent_bytes: body.length });
	}
}

/** Where the page keeps its database */
type StorageOption = { data_dir: string; relaxed_durability: boolean };

/** One page load */
type Visit = {
	browser: SupportedBrowser;
	/** e.g. "idb://pkm relaxed" */
	storage: string;
	kind: "first" | "return";
	result: PageResult;
	sent: Sent[];
};

/**
 * @param command a program's name
 * @returns its path, from the first directory in $PATH which has it
 */
function which(command: string): string {
	for (const dir of (process.env["PATH"] ?? "").split(path.delimiter)) {
		const file = path.join(dir, command);
		if (fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
			return file;
		}
	}
	throw new Error(`${command} is not in $PATH`);
}

/**
 * Start a browser, load `url` in it, and wait for the benchmark's result.
 *
 * @param browser which browser
 * @param profile the browser's profile directory, which keeps its HTTP cache
 *                and storage between visits
 * @param url     the benchmark page, with its query string
 * @returns what the page reported, or why it didn't
 */
async function load(browser: SupportedBrowser, profile: string, url: string): Promise<PageResult> {
	const instance = await puppeteer.launch({
		browser,
		executablePath: which(browser === "chrome" ? "google-chrome" : "firefox"),
		userDataDir: profile,
		headless: true,
	});
	try {
		const page = await instance.newPage();
		await page.goto(url);
		const handle = await page.waitForFunction(() => (window as { bench?: PageResult }).bench, { timeout: 300_000 });
		return await handle.jsonValue() as PageResult;
	} catch (error) {
		return { error: `the page didn't report: ${error}` };
	} finally {
		await instance.close();
	}
}

/**
 * @param bytes a size
 * @returns the size in MB, for tables
 */
function mb(bytes: number): string {
	return (bytes / 1e6).toFixed(2);
}

/**
 * @param visits the visits to compare
 * @returns a row per step, a column per visit, and each step's ms in the cells
 */
function steps_table(visits: Visit[]): Record<string, Record<string, number | string>> {
	const table: Record<string, Record<string, number | string>> = {};
	for (const visit of visits) {
		const column = `${visit.browser} ${visit.storage} ${visit.kind}`;
		const rows: Timing[] = "error" in visit.result ? [] : [
			{ step: "page load until the database is ready", ms: visit.result.ready_ms },
			...visit.result.timings,
		];
		for (const { step, ms } of rows) {
			table[step] ??= {};
			table[step][column] = Number(ms.toPrecision(2));
		}
	}
	return table;
}

async function main(): Promise<void> {
	const note_count = Number(process.argv[2] ?? 5000);
	A(Number.isInteger(note_count), `note count must be an integer, got ${process.argv[2]}`);
	const only = new RegExp(process.argv[3] ?? "");
	await build({ configFile: fileURLToPath(new URL("../vite.config.ts", import.meta.url)), logLevel: "error" });
	const site = new Site();
	const origin = await site.listen();

	const storages: StorageOption[] = ["idb://pkm", "opfs-ahp://pkm"].flatMap((data_dir) => [
		{ data_dir, relaxed_durability: false },
		{ data_dir, relaxed_durability: true },
	]);
	const visits: Visit[] = [];
	for (const browser of ["chrome", "firefox"] as const) {
		for (const { data_dir, relaxed_durability } of storages) {
			const storage = `${data_dir}${relaxed_durability ? " relaxed" : ""}`;
			if (!only.test(`${browser} ${storage}`)) {
				continue;
			}
			const profile = fs.mkdtempSync(path.join(os.tmpdir(), `pglite-eval-${browser}-`));
			const url = `${origin}/?db=${encodeURIComponent(data_dir)}&notes=${note_count}${relaxed_durability ? "&relaxed" : ""}`;
			try {
				for (const kind of ["first", "return"] as const) {
					let result = await load(browser, profile, url);
					if (!("error" in result) && result.created !== (kind === "first")) {
						result = { error: result.created ? "the database was gone, so the page made another" : "a database was already there" };
					}
					visits.push({ browser, storage, kind, result, sent: site.take_sent() });
					if ("error" in result) {
						console.error(`${browser} ${storage} ${kind} visit failed: ${result.error}`);
					}
				}
			} finally {
				fs.rmSync(profile, { recursive: true, force: true });
			}
		}
	}
	site.server.close();

	A.gt(visits.length, 0, `no runs match ${only}`);
	console.log(`Downloaded on the first visit, ${visits[0]!.browser} ${visits[0]!.storage} (MB):`);
	console.table(visits[0]!.sent.map(({ path, raw_bytes, sent_bytes }) => ({ path, raw: mb(raw_bytes), sent: mb(sent_bytes) })));
	console.table(visits.map(({ browser, storage, kind, result, sent }) => ({
		visit: `${browser} ${storage} ${kind}`,
		"downloaded MB": mb(sent.reduce((total, { sent_bytes }) => total + sent_bytes, 0)),
		requests: sent.length,
		"origin storage MB": "error" in result ? "error" : mb(result.storage_bytes ?? NaN),
	})));
	console.log("Milliseconds per step:");
	console.table(steps_table(visits));
}

await main();
