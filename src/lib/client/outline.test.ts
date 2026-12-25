import { A } from "ayy";
import * as fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Note } from "../note.ts";
import { apply_changes, child_places, same_places, type Entries, type OutlineAnswer, type OutlineChange, type OutlinePage } from "../outline.ts";
import { ApiError } from "./api.ts";
import type { OutlineCommand } from "./outline_keys.ts";
import type { Transport } from "./outline_queue.svelte.ts";
import { Outline } from "./outline.svelte.ts";

/** What becomes of a request: it's answered; it's lost on its way there; or its answer is lost */
type Fate = "answered" | "unsent" | "unheard";

/** @returns a copy, as a request or an answer is */
function copy<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

/** A server with one outline, which does what server/outline.ts does */
class FakeServer implements Transport {
	entries: Entries;
	notes = new Map<number, Note>();
	/** The changes it has made */
	changes: OutlineChange[] = [];
	/** What becomes of the next requests; the ones after them are answered */
	fates: Fate[] = [];
	/** What it says that the notes refer to */
	related: OutlinePage["related"] = { notes: {}, tweet_notes: {} };
	#next_id = 100;

	/** @param lines an outline whose lines are indented by a tab for each level; "x" stands for a deleted entry; the ids are 1, 2, and so on */
	constructor(...lines: string[]) {
		this.entries = lines.map((line, i) => ({ id: i + 1, level: /^\t*/.exec(line)![0].length, deleted: line.trim() === "x" }));
		for (const [i, line] of lines.entries()) {
			this.#write(i + 1, line.trim(), 1);
		}
	}

	#write(id: number, body: string, revision: number): void {
		this.notes.set(id, { id, birth_time: "2026-12-25T00:00:00.000000+00:00", parent_id: null, revision, format: "markdown", body, agent: null, reply_count: 0, source_url: null });
	}

	/** Edit a note, as another page would */
	edit(id: number, body: string): void {
		this.#write(id, body, this.notes.get(id)!.revision + 1);
	}

	/** @returns the outline as text, like the constructor takes it, with "|" for a line's end within a body */
	text(): string[] {
		return this.entries.map((e) => "\t".repeat(e.level) + (e.deleted ? "x" : this.notes.get(e.id)!.body.replaceAll("\n", "|")));
	}

	load(): Promise<OutlinePage> {
		return this.#send(() => {
			if (this.entries.length === 0) {
				throw new ApiError(404, { error: "no note 1" });
			}
			return { entries: [...this.entries], notes: this.entries.flatMap((e) => e.deleted ? [] : [this.notes.get(e.id)!]), related: this.related };
		});
	}

	change(change: OutlineChange): Promise<OutlineAnswer> {
		return this.#send(() => this.#make(copy(change)));
	}

	async #send<T>(handle: () => T): Promise<T> {
		const fate = this.fates.shift() ?? "answered";
		await Promise.resolve();
		if (fate === "unsent") {
			throw new TypeError("Failed to fetch");
		}
		const answer = copy(handle());
		await Promise.resolve();
		if (fate === "unheard") {
			throw new DOMException("The operation timed out", "TimeoutError");
		}
		return answer;
	}

	#make(change: OutlineChange): OutlineAnswer {
		const places = child_places(this.entries);
		const live = new Set(this.entries.filter((e) => !e.deleted).map((e) => e.id));
		const as_expected = change.children.every((c) => same_places(places.get(c.parent_id) ?? [], c.before))
			&& [...change.edits, ...change.delete].every((e) => live.has(e.id) && this.notes.get(e.id)!.revision === e.expected_revision);
		if (!as_expected) {
			throw new ApiError(409, { error: "The outline was changed elsewhere" });
		}
		const created_id = change.create === null ? null : this.#next_id++;
		if (created_id !== null) {
			this.#write(created_id, change.create!.body, 1);
		}
		for (const { id, body } of change.edits) {
			A.neq(body.trim(), "");
			this.edit(id, body);
		}
		const id_of = (id: number): number => id === 0 ? created_id! : id;
		const lists = change.children.map((c) => ({ parent_id: id_of(c.parent_id), before: c.before, after: c.after.map(([id, skipped]): [number, number] => [id_of(id), skipped]) }));
		const known = new Set(this.entries.map((e) => e.id));
		const added = lists.flatMap((c) => c.after.map(([id]) => id)).filter((id) => !known.has(id)).map((id) => ({ id, level: 1, deleted: id !== created_id && !change.restore.includes(id) }));
		const entries = apply_changes(this.entries, lists, added);
		A(entries !== null, "the change contradicts itself");
		this.entries = entries.every((e) => e.deleted) ? [] : entries;
		this.changes.push(change);
		const changed = [...(created_id === null ? [] : [created_id]), ...change.edits.map((e) => e.id), ...change.restore];
		return { created_id, notes: changed.map((id) => this.notes.get(id)!), related: { notes: {}, tweet_notes: {} } };
	}
}

/** Enough of a localStorage for drafts and folds */
class FakeStorage {
	items = new Map<string, string>();
	/** Whether nothing more fits */
	full = false;

	get length(): number {
		return this.items.size;
	}

	key(index: number): string | null {
		return [...this.items.keys()][index] ?? null;
	}

	getItem(key: string): string | null {
		return this.items.get(key) ?? null;
	}

	setItem(key: string, value: string): void {
		if (this.full) {
			throw new DOMException("It's full", "QuotaExceededError");
		}
		this.items.set(key, value);
	}

	removeItem(key: string): void {
		this.items.delete(key);
	}

	/** @returns the drafts, by their keys */
	drafts(): Record<string, string> {
		return Object.fromEntries([...this.items].filter(([key]) => key.startsWith("pkm-draft:")).map(([key, text]) => [key.slice(10), text]));
	}
}

let storage: FakeStorage;
let server: FakeServer;
let outline: Outline;
/** What the owner answers when asked, and the questions so far */
let confirmed: boolean;
let questions: string[];
/** How many times nothing was left of the outline */
let emptied: number;

beforeEach(() => {
	storage = new FakeStorage();
	vi.stubGlobal("localStorage", storage);
	confirmed = true;
	questions = [];
	emptied = 0;
});

afterEach(() => {
	vi.unstubAllGlobals();
});

/** Load the server's outline into a page, about the note with `id` */
async function open(id = 1): Promise<void> {
	outline = new Outline(await server.load(), id, {
		origins:     ["https://pkm.example"],
		link_origin: "https://pkm.example",
		transport:   server,
		confirm:     (question) => {
			questions.push(question);
			return confirmed;
		},
		onemptied:   () => {
			emptied++;
		},
	});
	outline.restore();
}

/** Do commands; a string which starts with ">" is typed after what's in the box */
function run(...actions: (OutlineCommand | `>${string}`)[]): void {
	for (const action of actions) {
		if (action.startsWith(">")) {
			outline.text += action.slice(1);
			outline.typed();
		} else {
			outline.run(action as OutlineCommand);
		}
	}
}

/** @returns the page's rows as text, "*" before those selected, "…" after one with something hidden below it, and the box in brackets */
function shown(): string[] {
	return outline.rows.map((r) => {
		const text = outline.editing?.id === r.id ? `[${outline.text}]` : outline.note_of(r.id)?.body ?? "x";
		return "\t".repeat(r.level) + (outline.selected_ids.has(r.id) ? "*" : "") + text.replaceAll("\n", "|") + (r.has_children && outline.folds.below.has(r.id) ? "…" : "");
	});
}

describe("an outline's commands", () => {
	beforeEach(async () => {
		server = new FakeServer("root", "\ta", "\t\ta1", "\t\ta2", "\tb", "\tc");
		await open(2);
	});

	it("show at once, are sent one after another, and can be undone and redone", async () => {
		run("move_down", "demote_subtree");
		const after = ["root", "\tb", "\t\t*a", "\t\t\ta1", "\t\t\ta2", "\tc"];
		expect(shown()).toEqual(after);
		expect(server.changes).toEqual([]);
		expect(await outline.queue.settled()).toBe(true);
		expect(server.text()).toEqual(after.map((line) => line.replace("*", "")));
		run("undo", "undo", "undo");
		expect(outline.message?.text).toBe("There's nothing to undo.");
		expect(shown()).toEqual(["root", "\t*a", "\t\ta1", "\t\ta2", "\tb", "\tc"]);
		run("redo", "redo", "redo");
		await outline.queue.settled();
		expect(shown()).toEqual(after);
		expect(server.text()).toEqual(after.map((line) => line.replace("*", "")));
	});

	it("say why they can't be done, and change nothing", () => {
		run("promote");
		expect(outline.message?.text).toBe("Already at the highest level.");
		run("next");
		expect(outline.message).toBeNull();
		run("parent", "parent", "remove");
		expect(outline.message?.text).toBe("The outline's first heading can't be deleted here.");
		expect(shown()).toEqual(["*root", "\ta", "\t\ta1", "\t\ta2", "\tb", "\tc"]);
	});

	it("move several siblings at once, and mark them", async () => {
		run("next_sibling", "extend_down", "extend_down");
		expect(outline.message?.text).toContain("no further entry");
		run("move_up", "next_todo");
		expect(shown()).toEqual(["root", "\t*TODO b", "\t*TODO c", "\ta", "\t\ta1", "\t\ta2"]);
		run("extend_up");
		expect(shown()[2]).toBe("\tTODO c");
		await outline.queue.settled();
		expect(server.changes.map((c) => c.edits.length)).toEqual([0, 2]);
	});

	it("delete subtrees, and select what's nearest", async () => {
		run("remove");
		expect(shown()).toEqual(["root", "\t*b", "\tc"]);
		expect(outline.message).toEqual({ text: "Deleted 3 entries.", undo: true });
		run("next_sibling", "remove", "remove");
		expect(shown()).toEqual(["*root"]);
		run("undo", "undo", "undo");
		await outline.queue.settled();
		expect(server.text()).toEqual(["root", "\ta", "\t\ta1", "\t\ta2", "\tb", "\tc"]);
		expect(shown()).toEqual(["root", "\t*a", "\t\ta1", "\t\ta2", "\tb", "\tc"]);
	});

	it("ask before deleting more than 10 entries", async () => {
		server = new FakeServer("root", "\ta", ...Array.from({ length: 10 }, (_, i) => `\t\ta${i}`));
		await open(2);
		confirmed = false;
		run("remove");
		expect(questions).toEqual(["Delete 11 entries?"]);
		expect(shown()).toHaveLength(12);
		confirmed = true;
		run("remove");
		expect(shown()).toEqual(["*root"]);
	});

	it("open a folded entry which takes in another one", () => {
		run("fold", "next", "demote");
		expect(shown()).toEqual(["root", "\ta", "\t\ta1", "\t\ta2", "\t\t*b", "\tc"]);
	});

	it("don't promote a heading alone when its children are folded away", () => {
		run("fold", "demote");
		expect(outline.message?.text).toMatch(/^Hidden subtree/);
	});
});

describe("folding", () => {
	beforeEach(async () => {
		server = new FakeServer("root", "\ta", "\t\ta1", "\t\t\ta11", "\tb");
		await open(4);
	});

	it("goes on from CHILDREN to SUBTREE only right after it", () => {
		run("parent", "parent", "fold");
		expect(shown()).toEqual(["root", "\t*a…", "\tb"]);
		run("fold");
		expect(shown()).toEqual(["root", "\t*a", "\t\ta1…", "\tb"]);
		run("fold");
		expect(shown()).toEqual(["root", "\t*a", "\t\ta1", "\t\t\ta11", "\tb"]);
		run("fold", "fold", "next", "previous", "fold");
		expect(shown()).toEqual(["root", "\t*a…", "\tb"]);
	});

	it("selects what's still visible, and is kept for the next page", async () => {
		run("fold_all");
		expect(shown()).toEqual(["root", "\t*a…", "\tb"]);
		await open(5);
		expect(shown()).toEqual(["root", "\ta…", "\t*b"]);
		// The page's own note is shown, with everything which it's under opened
		await open(4);
		expect(shown()).toEqual(["root", "\ta", "\t\ta1", "\t\t\t*a11", "\tb"]);
	});
});

describe("editing", () => {
	beforeEach(async () => {
		server = new FakeServer("root", "\ta", "\tb");
		await open(2);
	});

	it("saves an entry when it's left, and has a draft until the server has it", async () => {
		run("edit", ">lpha");
		expect(storage.drafts()).toEqual({ "edit:2@1": "alpha" });
		run("escape");
		expect(shown()).toEqual(["root", "\t*alpha", "\tb"]);
		expect(storage.drafts()).toEqual({ "edit:2@1": "alpha" });
		run("edit", ">bet");
		await outline.queue.settled();
		// What was typed since goes on from the new revision
		expect(storage.drafts()).toEqual({ "edit:2@2": "alphabet" });
		run("escape");
		await outline.queue.settled();
		expect(storage.drafts()).toEqual({});
		expect(server.text()).toEqual(["root", "\talphabet", "\tb"]);
		run("undo", "undo");
		await outline.queue.settled();
		expect(server.text()).toEqual(["root", "\ta", "\tb"]);
	});

	it("sends nothing if the text is as it was, and brings back the text of an entry which was emptied", async () => {
		run("edit", ">x");
		outline.text = "a";
		outline.typed();
		expect(storage.drafts()).toEqual({});
		run("escape", "edit");
		outline.text = "";
		outline.typed();
		run("escape");
		expect(outline.message?.text).toContain("can't be empty");
		expect(shown()).toEqual(["root", "\t*a", "\tb"]);
		await outline.queue.settled();
		expect(server.changes).toEqual([]);
	});

	it("leaves Ctrl+Z to the text, unless the last thing done was a command", () => {
		run("edit", ">x");
		expect(outline.undoes).toBe(false);
		run("move_down", "demote");
		expect(outline.undoes).toBe(true);
		run("undo", "undo");
		expect([outline.undoes, outline.redoes]).toEqual([false, true]);
		expect(shown()).toEqual(["root", "\t*[ax]", "\tb"]);
		run("redo", ">y");
		expect([outline.undoes, outline.redoes]).toEqual([false, false]);
		expect(shown()).toEqual(["root", "\tb", "\t*[axy]"]);
	});

	it("goes on from a draft which was left earlier, or discards it", async () => {
		storage.setItem("pkm-draft:edit:2@1", "a, continued");
		run("edit");
		expect([outline.text, outline.editing?.draft]).toEqual(["a, continued", "left"]);
		outline.discard();
		expect([outline.text, outline.editing?.draft]).toEqual(["a", "none"]);
		expect(storage.drafts()).toEqual({});
	});

	it("saves a draft of an older revision only if told to", async () => {
		storage.setItem("pkm-draft:edit:2@1", "a, continued");
		server.edit(2, "a, changed");
		await open(2);
		run("edit", "escape");
		expect(outline.message?.text).toContain("Not saved");
		expect(storage.drafts()).toEqual({ "edit:2@1": "a, continued" });
		run("edit");
		outline.replace();
		expect(storage.drafts()).toEqual({ "edit:2@2": "a, continued" });
		run("escape");
		await outline.queue.settled();
		expect(server.text()[1]).toBe("\ta, continued");
	});

	it("loads the outline again when the server refuses a change, and keeps what was typed", async () => {
		server.edit(3, "b, changed");
		run("next", "edit", ">ee");
		run("escape", "move_up");
		await outline.queue.settled();
		expect(outline.message?.text).toBe("The outline was changed elsewhere. It was loaded again, and what you typed was kept as a draft.");
		expect(shown()).toEqual(["root", "\ta", "\t*b, changed"]);
		expect(storage.drafts()).toEqual({ "edit:3@1": "bee" });
	});
});

describe("new entries", () => {
	beforeEach(async () => {
		server = new FakeServer("root", "\ta", "\t\ta1", "\tb");
		await open(2);
	});

	it("are sent once they're left, with what they did to their neighbors", async () => {
		run("add_here", ">new", "demote_subtree", "undo");
		expect(server.changes).toEqual([]);
		expect(shown()).toEqual(["root", "\ta", "\t*[new]", "\t\ta1", "\tb"]);
		run("escape");
		await outline.queue.settled();
		expect(server.text()).toEqual(["root", "\ta", "\tnew", "\t\ta1", "\tb"]);
		expect(server.changes).toHaveLength(1);
		expect(storage.drafts()).toEqual({});
		run("undo");
		expect(shown()).toEqual(["root", "\t*a", "\t\ta1", "\tb"]);
		run("redo", "edit", ">er");
		run("escape");
		await outline.queue.settled();
		expect(server.text()).toEqual(["root", "\ta", "\tnewer", "\t\ta1", "\tb"]);
	});

	it("go away if they're left empty, along with a split", async () => {
		run("add_after", "add_after_todo", "escape");
		expect(shown()).toEqual(["root", "\t*a", "\t\ta1", "\tb"]);
		run("edit", "> and z");
		outline.run("add_here", 1);
		expect(shown()).toEqual(["root", "\ta", "\t*[and z]", "\t\ta1", "\tb"]);
		outline.text = "";
		outline.typed();
		outline.erase_new();
		expect(shown()).toEqual(["root", "\t*[a and z]", "\t\ta1", "\tb"]);
		expect(outline.editing?.caret).toBe(1);
		await outline.queue.settled();
		expect(server.text()[1]).toBe("\ta and z");
	});

	it("take what follows the caret, or go above if it's at the start", async () => {
		run("edit", ">\nmore\ntext");
		outline.run("add_here", 6);
		outline.run("add_here", 0);
		run(">above", "escape");
		await outline.queue.settled();
		expect(server.text()).toEqual(["root", "\ta|more", "\tabove", "\ttext", "\t\ta1", "\tb"]);
	});

	it("split a note with other line endings where the caret is, and keep the indentation of what follows", async () => {
		server.edit(2, "first\r\nsecond\r\n\r\n    code");
		await open(2);
		run("edit");
		outline.run("add_here", "first\nsecond".length);
		expect(outline.text).toBe("    code");
		run("escape");
		await outline.queue.settled();
		expect(server.text()).toContain("\tfirst|second");
	});

	it("aren't sent when a note with other line endings is only looked at", async () => {
		server.edit(2, "first\r\nsecond");
		await open(2);
		run("edit", "escape");
		expect(outline.queue.empty).toBe(true);
	});

	it("go to another level with each Tab, though the first one unfolds the entry above", () => {
		run("fold", "add_after", "fold");
		expect(outline.rows.find((r) => r.id === outline.editing!.id)!.level).toBe(2);
		run("fold");
		expect(outline.rows.find((r) => r.id === outline.editing!.id)!.level).not.toBe(2);
	});

	it("go through the levels they can have with Tab while they're empty", () => {
		run("next", "add_after");
		const levels = Array.from({ length: 5 }, () => {
			run("fold");
			return outline.rows.find((r) => r.id === outline.editing?.id)?.level;
		});
		expect(levels).toEqual([3, 2, 1, 2, 3]);
	});

	it("come back after a reload with their place and what they were split from", async () => {
		run("edit", "> and z");
		outline.run("add_here", 1);
		run(">!");
		await outline.queue.settled();
		await open(4);
		expect(shown()).toEqual(["root", "\ta", "\t*[and z!]", "\t\ta1", "\tb"]);
		expect(outline.editing?.draft).toBe("left");
		run("escape");
		await outline.queue.settled();
		expect(server.text()).toEqual(["root", "\ta", "\tand z!", "\t\ta1", "\tb"]);
		expect(storage.drafts()).toEqual({});
	});

	it("come back as the root's last child if their place is gone", async () => {
		run("add_here", ">new");
		server = new FakeServer("root", "\tb", "\ta");
		await open(2);
		expect(shown()).toEqual(["root", "\tb", "\ta", "\t*[new]"]);
		outline.discard();
		expect(shown()).toEqual(["root", "\t*b", "\ta"]);
		expect(storage.drafts()).toEqual({});
	});

	it("can be moved, edited, and undone before the server has made them", async () => {
		run("add_after", ">n1", "add_after", ">n2", "escape", "move_up", "edit", ">!", "escape", "undo", "undo");
		expect(shown()).toEqual(["root", "\ta", "\t\ta1", "\tn1", "\t*n2", "\tb"]);
		run("remove", "undo");
		await outline.queue.settled();
		expect(server.text()).toEqual(["root", "\ta", "\t\ta1", "\tn1", "\tn2", "\tb"]);
		expect(storage.drafts()).toEqual({});
	});
});

describe("a new entry's draft", () => {
	beforeEach(async () => {
		server = new FakeServer("root", "\ta", "\tb");
		await open(2);
	});

	it("stays until the server has the entry, even if it's edited and put back as it was", async () => {
		server.fates = ["unsent"];
		run("add_after", ">new", "escape");
		await outline.queue.settled();
		run("edit", ">!");
		outline.text = "new";
		outline.typed();
		expect(Object.values(storage.drafts()).join()).toContain("new");
	});

	it("goes away once there's nothing in it but blanks", () => {
		run("add_after", ">\n");
		expect(storage.drafts()).toEqual({});
	});

	it("stays if it can't be saved again when it comes back", async () => {
		run("add_after", ">new");
		storage.full = true;
		await open(2);
		expect(outline.text).toBe("new");
		expect(Object.values(storage.drafts()).join()).toContain("new");
	});

	it("stays if it comes back in the millisecond in which it was begun", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		try {
			run("add_after", ">new");
			await open(2);
			expect(Object.values(storage.drafts()).join()).toContain("new");
		} finally {
			vi.useRealTimers();
		}
	});

	it("comes back as the root's last child if the entry which it was under is gone", async () => {
		run("add_after", "fold", ">new");
		expect(shown()).toEqual(["root", "\ta", "\t\t*[new]", "\tb"]);
		server.entries = server.entries.filter((e) => e.id !== 2);
		await open(1);
		expect(shown()).toEqual(["root", "\tb", "\t*[new]"]);
	});

	it("comes back as the root's last child if the entry which it was under was deleted, but still shows", async () => {
		server = new FakeServer("root", "\ta", "\t\ta1");
		await open(3);
		run("add_after", ">under");
		expect(shown()).toEqual(["root", "\ta", "\t\ta1", "\t\t*[under]"]);
		server.entries = server.entries.map((e) => ({ ...e, deleted: e.id === 2 }));
		await open(1);
		expect(shown()).toEqual(["root", "\tx", "\t\ta1", "\t*[under]"]);
	});
});

describe("a lost answer", () => {
	beforeEach(async () => {
		server = new FakeServer("root", "\ta", "\tb");
		await open(2);
	});

	it("stops the commands until the outline shows what became of the request", async () => {
		server.fates = ["unheard"];
		run("add_after", ">new", "escape", "move_down");
		expect(await outline.queue.settled()).toBe(false);
		expect(outline.queue.trouble).toContain("didn't answer");
		run("move_up");
		expect(outline.message?.text).toContain("Nothing can be changed");
		await outline.queue.retry();
		expect(outline.queue.trouble).toBeNull();
		expect(server.text()).toEqual(["root", "\ta", "\tb", "\tnew"]);
		expect(server.changes).toHaveLength(2);
	});

	it("sends the request again if it never arrived", async () => {
		server.fates = ["unsent", "unsent"];
		run("move_down");
		await outline.queue.settled();
		await outline.queue.retry();
		expect(outline.queue.trouble).not.toBeNull();
		await outline.queue.retry();
		expect(server.text()).toEqual(["root", "\tb", "\ta"]);
	});

	it("to deleting the last entry which was left is found out", async () => {
		server = new FakeServer("x", "\ta");
		await open(2);
		server.fates = ["unheard"];
		run("remove");
		await outline.queue.settled();
		await outline.queue.retry();
		expect(outline.queue.trouble).toBeNull();
		expect(emptied).toBe(1);
	});
});

describe("a change which the server refuses", () => {
	beforeEach(async () => {
		server = new FakeServer("root", "\ta", "\tb");
		await open(2);
	});

	it("isn't taken for one which it made", async () => {
		server.edit(2, "a, changed elsewhere");
		run("edit", ">!", "escape");
		expect(await outline.queue.settled()).toBe(false);
		expect(await outline.queue.settled()).toBe(true);
	});

	it("ends the wait for a TODO state", async () => {
		server.edit(2, "a, changed elsewhere");
		run("edit", ">!", "escape", "next", "todo");
		await outline.queue.settled();
		expect(outline.choosing_todo).toBe(false);
	});

	it("doesn't go on editing an entry which is no longer in the outline, though the outline refers to its note", async () => {
		run("move_down", "edit", ">!");
		server.related.notes[2] = copy(server.notes.get(2)!);
		server.entries = server.entries.filter((e) => e.id !== 2);
		await outline.queue.settled();
		expect(outline.editing).toBeNull();
		expect(shown()).toEqual(["*root", "\tb"]);
	});
});

describe("passing through", () => {
	beforeEach(async () => {
		server = new FakeServer("root", "\ta", "\tb", "\tc");
		storage.setItem("pkm-draft:edit:3@1", "b, as it was once going to be");
		await open(2);
		run("edit");
		outline.edit_beside(1);
	});

	it("an entry with an old draft leaves both as they were", async () => {
		expect(outline.text).toBe("b, as it was once going to be");
		outline.edit_beside(1);
		run("escape");
		await outline.queue.settled();
		expect(server.changes).toEqual([]);
		expect(storage.drafts()).toEqual({ "edit:3@1": "b, as it was once going to be" });
	});

	it("saves the draft once it was typed in", async () => {
		run(">!");
		outline.edit_beside(1);
		await outline.queue.settled();
		expect(server.text()).toContain("\tb, as it was once going to be!");
	});
});

describe("Ctrl+Z while editing", () => {
	beforeEach(async () => {
		server = new FakeServer("root", "\ta", "\tb", "\tc");
		await open(2);
	});

	it("undoes a move after more commands than can be undone", () => {
		for (let i = 0; i < 60; i++) {
			run("move_down", "move_up");
		}
		run("edit", ">!");
		expect(outline.undoes).toBe(false);
		run("move_down");
		expect(outline.undoes).toBe(true);
	});

	it("redoes a move made after others were undone", () => {
		run("move_down", "move_down", "move_up", "undo", "undo", "undo", "edit", "move_down", "undo");
		expect(outline.redoes).toBe(true);
	});
});

/** Something done on the page, or to its requests */
type Action =
	| { kind: "command"; command: OutlineCommand; caret: number }
	| { kind: "type"; text: string }
	| { kind: "mark"; state: "TODO" | null }
	| { kind: "click"; row: number }
	| { kind: "wait" }
	| { kind: "fates"; fates: Fate[] }
	| { kind: "reload" };

const COMMANDS: OutlineCommand[] = [
	"next", "previous", "next_sibling", "previous_sibling", "parent", "extend_down", "extend_up", "fold", "fold_all", "edit", "escape",
	"add_here", "add_here_todo", "add_after", "add_after_todo", "promote", "demote", "promote_subtree", "demote_subtree", "move_up", "move_down",
	"next_todo", "previous_todo", "remove", "undo", "redo",
];

/** The commands which no key or button does while an entry is edited */
const SELECTED_ONLY: ReadonlySet<OutlineCommand> = new Set(["next", "previous", "next_sibling", "previous_sibling", "parent", "extend_down", "extend_up", "edit", "next_todo", "previous_todo"]);

const any_action: fc.Arbitrary<Action> = fc.oneof(
	{ weight: 12, arbitrary: fc.record({ kind: fc.constant("command" as const), command: fc.constantFrom(...COMMANDS), caret: fc.nat({ max: 6 }) }) },
	{ weight: 6, arbitrary: fc.record({ kind: fc.constant("type" as const), text: fc.constantFrom("x", "yz", "two\nlines", "- list", "", "TODO w", "p q") }) },
	{ weight: 1, arbitrary: fc.record({ kind: fc.constant("mark" as const), state: fc.constantFrom("TODO" as const, null) }) },
	{ weight: 2, arbitrary: fc.record({ kind: fc.constant("click" as const), row: fc.nat() }) },
	{ weight: 2, arbitrary: fc.constant({ kind: "wait" as const }) },
	{ weight: 1, arbitrary: fc.record({ kind: fc.constant("fates" as const), fates: fc.array(fc.constantFrom<Fate>("answered", "unsent", "unheard"), { maxLength: 3 }) }) },
	{ weight: 1, arbitrary: fc.constant({ kind: "reload" as const }) },
);

/** Wait until the server has everything, trying again as often as it takes */
async function settle(): Promise<void> {
	server.fates = [];
	await outline.queue.settled();
	while (outline.queue.trouble !== null) {
		await outline.queue.retry();
	}
}

async function act(action: Action): Promise<void> {
	switch (action.kind) {
		case "command":
			if (outline.editing === null) {
				outline.run(action.command);
			} else if (!SELECTED_ONLY.has(action.command)) {
				outline.run(action.command, Math.min(action.caret, outline.text.length));
			}
			return;
		case "type":
			if (outline.editing !== null) {
				outline.text = action.text;
				outline.typed();
			}
			return;
		case "mark":
			outline.choose_todo(action.state);
			return;
		case "click":
			outline.click(outline.rows[action.row % outline.rows.length]!.id);
			return;
		case "wait":
			await outline.queue.settled();
			return;
		case "fates":
			server.fates = action.fates;
			return;
		case "reload": {
			await settle();
			const edited = outline.editing === null ? null : outline.saved_id(outline.editing.id);
			await open(edited ?? 1);
			if (edited !== null) {
				// Goes on from the draft
				outline.run("edit");
			}
			return;
		}
	}
}

describe("whatever is done", () => {
	const levels = fc.array(fc.tuple(fc.integer({ min: 1, max: 3 }), fc.constantFrom("w", "w", "w", "x")), { maxLength: 6 });

	it("the server ends up with the outline on the page, and no draft is left", async () => {
		await fc.assert(fc.asyncProperty(levels, fc.array(any_action, { maxLength: 40 }), async (rest, actions) => {
			storage.items.clear();
			// A deleted entry is shown only above one which isn't
			const lines = ["root", ...rest.map(([level, text]) => "\t".repeat(level) + text), "\tlast"];
			const kept = lines.filter((line, i) => line.trim() !== "x" || /^\t*/.exec(lines[i + 1]!)![0].length > /^\t*/.exec(line)![0].length && lines[i + 1]!.trim() !== "x");
			server = new FakeServer(...kept);
			await open();
			const changes = server.changes;
			for (const action of actions) {
				await act(action);
				const visible = new Set(outline.rows.map((r) => r.id));
				expect(visible.has(outline.selection.head)).toBe(true);
				expect(outline.editing === null || outline.editing.id === outline.selection.head).toBe(true);
			}
			outline.leave();
			await settle();
			const page = outline.entries.map((e) => "\t".repeat(e.level) + (e.deleted ? "x" : outline.note_of(e.id)!.body.replaceAll("\n", "|")));
			expect(page).toEqual(server.text());
			expect(storage.drafts()).toEqual({});
			expect(server.changes).toBe(changes);
			expect(outline.message?.text ?? "").not.toContain("loaded again");
		}), { numRuns: 1000 });
	});
});
