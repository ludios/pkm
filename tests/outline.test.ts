import { A } from "ayy";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import {
	RefusedError, change_of, delete_subtrees, index_of, insert_entry, move_subtrees, place_after, place_below, reversed, shift_levels, sibling_of,
	type Entries, type Entry, type OutlineChange, type OutlinePage, type Step,
} from "../src/lib/outline.ts";
import { NoteNotFoundError, create_note, delete_note, edit_note, get_note, move_note } from "../src/lib/server/notes.ts";
import { OutlineConflictError, change_outline, get_outline } from "../src/lib/server/outline.ts";
import { fresh_database, insert_note, insert_user } from "./test_db.ts";

let sql: postgres.Sql;
let owner_id: number;

beforeAll(async () => {
	sql = fresh_database();
	owner_id = await insert_user(sql, "outliner");
}, 60_000);

afterAll(async () => {
	await sql?.end();
});

/** A browser's side of an outline: its entries, and what it knows of their notes */
class Client {
	readonly root_id: number;
	entries: Entries;
	readonly note_ids = new Map<number, number>();
	readonly revisions: Map<number, number>;

	private constructor(page: OutlinePage) {
		this.root_id = page.entries[0]!.id;
		this.entries = page.entries;
		this.revisions = new Map(page.notes.map((n) => [n.id, n.revision]));
	}

	static async load(note_id: number): Promise<Client> {
		return new Client(await get_outline(sql, owner_id, note_id, []));
	}

	/** @returns the index of the entry whose note has the id */
	at(id: number): number {
		return index_of(this.entries, id);
	}

	/** @returns the step from the entries as they are to `after` */
	step(after: Entries, more: Partial<Step> = {}): Step {
		return { before: this.entries, after, edits: [], made: null, ...more };
	}

	change(step: Step): OutlineChange {
		return change_of(this.root_id, step, this.note_ids, this.revisions);
	}

	/** Have the server do the step */
	async send(step: Step): Promise<void> {
		const answer = await change_outline(sql, owner_id, this.change(step), []);
		if (answer.created_id !== null) {
			this.note_ids.set(step.made!.id, answer.created_id);
		}
		for (const note of answer.notes) {
			this.revisions.set(note.id, note.revision);
		}
		this.entries = step.after;
	}

	/** @returns the entries, with the ids of their notes */
	saved(): Entry[] {
		return this.entries.map((e) => ({ ...e, id: this.note_ids.get(e.id) ?? e.id }));
	}
}

/** Make a thread of notes with the bodies given, each replying to the one named, or to the first; the first starts it */
async function thread(...notes: [body: string, parent?: string][]): Promise<Record<string, number>> {
	const ids: Record<string, number> = {};
	let root: number | null = null;
	for (const [body, parent] of notes) {
		ids[body] = await insert_note(sql, owner_id, body, "markdown", parent === undefined ? root : ids[parent]!);
		root ??= ids[body];
	}
	return ids;
}

/** @returns each entry's body and level */
async function shape(note_id: number): Promise<[string, number][]> {
	const page = await get_outline(sql, owner_id, note_id, []);
	const bodies = new Map(page.notes.map((n) => [n.id, n.body]));
	return page.entries.map((e) => [bodies.get(e.id) ?? "DELETED", e.level]);
}

/** @returns pseudorandom numbers from 0 to below `n`, the same for the same seed */
function random(seed: number): (n: number) => number {
	let state = seed;
	return (n) => {
		state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
		return (state >> 8) % n;
	};
}

describe("get_outline", () => {
	it("is of the note's whole thread, and refuses a missing note", async () => {
		const ids = await thread(["root"], ["a"], ["b", "a"]);
		expect(await shape(ids["b"]!)).toEqual([["root", 0], ["a", 1], ["b", 2]]);
		await expect(get_outline(sql, owner_id, 999_999_999, [])).rejects.toThrow(NoteNotFoundError);
	});

	it("puts a note moved in after the ones ordered, and one moved back where it was, at its level", async () => {
		const ids = await thread(["root"], ["a"], ["b"], ["c"], ["c1", "c"]);
		const client = await Client.load(ids["root"]!);
		const c = client.at(ids["c"]!);
		await client.send(client.step(move_subtrees(client.entries, c, c, -1)));
		await client.send(client.step(shift_levels(client.entries, 1, 1, 1, false)));
		expect(await shape(ids["root"]!)).toEqual([["root", 0], ["a", 2], ["c", 1], ["c1", 2], ["b", 1]]);
		await move_note(sql, owner_id, ids["c1"]!, ids["root"]!);
		await move_note(sql, owner_id, ids["a"]!, ids["b"]!);
		expect(await shape(ids["root"]!)).toEqual([["root", 0], ["c", 1], ["b", 1], ["a", 2], ["c1", 1]]);
		await move_note(sql, owner_id, ids["a"]!, ids["root"]!);
		expect(await shape(ids["root"]!)).toEqual([["root", 0], ["a", 2], ["c", 1], ["b", 1], ["c1", 1]]);
	});
});

describe("change_outline", () => {
	it("leads to the outline which the browser shows, through any commands, and through undoing and redoing them all", async () => {
		const pick = random(7);
		for (let run = 0; run < 12; run++) {
			const notes: [string, string?][] = [["root"], ["n1"]];
			for (let i = 2; i < 8; i++) {
				notes.push([`n${i}`, `n${1 + pick(i - 1)}`]);
			}
			const ids = await thread(...notes);
			await delete_note(sql, owner_id, ids[`n${1 + pick(3)}`]!);
			const client = await Client.load(ids["root"]!);
			const done: Step[] = [];
			let next_id = -1;
			for (let i = 0; i < 40; i++) {
				const { entries } = client;
				const at = pick(entries.length);
				const next = sibling_of(entries, at, 1);
				const last = next !== -1 && pick(2) === 0 ? next : at;
				let step: Step;
				try {
					switch (pick(9)) {
						case 0:
							step = client.step(shift_levels(entries, at, at, -1, false));
							break;
						case 1:
							step = client.step(shift_levels(entries, at, at, 1, false));
							break;
						case 2:
							step = client.step(shift_levels(entries, at, last, -1, true));
							break;
						case 3:
							step = client.step(shift_levels(entries, at, last, 1, true));
							break;
						case 4:
							step = client.step(move_subtrees(entries, at, last, -1));
							break;
						case 5:
							step = client.step(move_subtrees(entries, at, last, 1));
							break;
						case 6:
							step = client.step(delete_subtrees(entries, at, last));
							break;
						default: {
							const id = next_id--;
							const place = pick(2) === 0 ? place_after(entries, at) : place_below(entries, at);
							const split = entries[at]!;
							const edits = split.deleted ? [] : [{ id: split.id, before: "?", after: `split ${id}` }];
							step = client.step(insert_entry(entries, id, place), { made: { id, body: `new ${id}`, format: "markdown" }, edits });
						}
					}
				} catch (e) {
					A(e instanceof RefusedError);
					continue;
				}
				if (step.after.every((e) => e.deleted) || step.after.length === 0) {
					continue;
				}
				await client.send(step);
				done.push(step);
				expect((await get_outline(sql, owner_id, client.root_id, [])).entries).toEqual(client.saved());
			}
			expect(done.length).toBeGreaterThan(5);
			for (const step of done.toReversed()) {
				await client.send(reversed({ ...step, edits: [] }));
				expect((await get_outline(sql, owner_id, client.root_id, [])).entries).toEqual(client.saved());
			}
			for (const step of done) {
				await client.send({ ...step, edits: [] });
				expect((await get_outline(sql, owner_id, client.root_id, [])).entries).toEqual(client.saved());
			}
		}
	}, 60_000);

	it("splits an entry in one change, answering with both notes and the ones which moved", async () => {
		const ids = await thread(["root"], ["one two"], ["child", "one two"]);
		const client = await Client.load(ids["root"]!);
		const at = client.at(ids["one two"]!);
		const step = client.step(insert_entry(client.entries, -1, place_below(client.entries, at)), {
			edits: [{ id: ids["one two"]!, before: "one two", after: "one" }],
			made:  { id: -1, body: "two", format: "markdown" },
		});
		const answer = await change_outline(sql, owner_id, client.change(step), []);
		expect(await shape(ids["root"]!)).toEqual([["root", 0], ["one", 1], ["two", 1], ["child", 2]]);
		const [one, two, child] = [ids["one two"]!, answer.created_id!, ids["child"]!];
		expect(answer.notes.map((n) => n.id).toSorted((a, b) => a - b)).toEqual([one, two, child].toSorted((a, b) => a - b));
		expect(answer.notes.find((n) => n.id === one)).toMatchObject({ body: "one", revision: 2 });
		expect(answer.related.notes[ids["root"]!]?.reply_count).toBe(2);
	});

	it("changes nothing if the outline isn't as the change expects", async () => {
		const ids = await thread(["root"], ["a"], ["b"], ["c"]);
		const [root, a, b, c] = [ids["root"]!, ids["a"]!, ids["b"]!, ids["c"]!];
		const client = await Client.load(root);
		const swap    = client.change(client.step(move_subtrees(client.entries, 1, 1, 1)));
		const removal = client.change(client.step(delete_subtrees(client.entries, 2, 2)));
		const edit    = client.change(client.step(client.entries, { edits: [{ id: c, before: "c", after: "mine" }] }));
		const refused = async (change: OutlineChange): Promise<void> => {
			const before = await shape(root);
			await expect(change_outline(sql, owner_id, change, [])).rejects.toThrow(OutlineConflictError);
			expect(await shape(root)).toEqual(before);
		};

		// A revision, or a list, which has changed since
		await edit_note(sql, owner_id, c, { body: "theirs", expected_revision: 1, agent: null });
		await refused(edit);
		// All or nothing: the list is as expected, but the edit isn't
		await refused({ ...swap, edits: edit.edits });
		// A reply which the browser hasn't heard of, below the entry to delete
		const reply = (await create_note(sql, owner_id, { body: "reply", format: "text", parent_id: b, agent: null })).id;
		await refused(removal);
		await delete_note(sql, owner_id, reply);
		await create_note(sql, owner_id, { body: "d", format: "text", parent_id: root, agent: null });
		await refused(swap);

		// A note of another thread, or of another owner, or the wrong root
		const elsewhere = await insert_note(sql, owner_id, "elsewhere");
		const theirs    = await insert_note(sql, await insert_user(sql, "someone"), "theirs");
		for (const id of [elsewhere, theirs]) {
			await refused({ root_id: root, create: null, edits: [], children: [{ parent_id: a, before: [], after: [[id, 0]] }], delete: [], restore: [] });
			await refused({ root_id: root, create: null, edits: [{ id, body: "x", expected_revision: 1 }], children: [], delete: [], restore: [] });
			await refused({ root_id: root, create: null, edits: [], children: [], delete: [{ id, expected_revision: 1 }], restore: [] });
		}
		await refused({ root_id: a, create: null, edits: [], children: [], delete: [], restore: [] });
		await delete_note(sql, owner_id, elsewhere);
		await refused({ root_id: root, create: null, edits: [], children: [{ parent_id: a, before: [], after: [[elsewhere, 0]] }], delete: [], restore: [elsewhere] });

		// Lists which would make a circle
		await refused({
			root_id: root, create: null, edits: [], delete: [], restore: [],
			children: [{ parent_id: a, before: [], after: [[b, 0]] }, { parent_id: b, before: [], after: [[a, 0]] }],
		});
	});

	it("doesn't bring an entry back if its siblings were ordered otherwise meanwhile", async () => {
		const ids = await thread(["root"], ["a"], ["b"], ["c"]);
		const client = await Client.load(ids["root"]!);
		const removal = client.step(delete_subtrees(client.entries, 1, 1));
		await client.send(removal);
		const other = await Client.load(ids["root"]!);
		await other.send(other.step(move_subtrees(other.entries, 1, 1, 1)));
		await expect(client.send(reversed(removal))).rejects.toThrow(OutlineConflictError);
		expect(await shape(ids["root"]!)).toEqual([["root", 0], ["c", 1], ["b", 1]]);
	});

	it("deletes the last entry below a deleted root", async () => {
		const ids = await thread(["root"], ["a"]);
		await delete_note(sql, owner_id, ids["root"]!);
		const client = await Client.load(ids["a"]!);
		await client.send(client.step(delete_subtrees(client.entries, 1, 1)));
		await expect(get_note(sql, owner_id, ids["a"]!)).rejects.toThrow(NoteNotFoundError);
		await expect(change_outline(sql, owner_id, { root_id: client.root_id, create: null, edits: [], children: [], delete: [], restore: [] }, [])).rejects.toThrow(NoteNotFoundError);
	});

	it("refuses an empty body, changing nothing", async () => {
		const ids = await thread(["root"], ["a"]);
		const client = await Client.load(ids["root"]!);
		const step = client.step(client.entries, { edits: [{ id: ids["a"]!, before: "a", after: " " }] });
		await expect(client.send(step)).rejects.toThrow("needs some text");
		expect(await shape(ids["root"]!)).toEqual([["root", 0], ["a", 1]]);
	});
});
