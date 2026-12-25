import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { MAX_PAGE } from "../src/lib/note.ts";
import { MAX_THREAD, NoteNotFoundError, ThreadCycleError, create_note, delete_note, edit_note, find_related, get_note, get_thread, list_notes, move_note, shown_above, thread_members, thread_reply_to } from "../src/lib/server/notes.ts";
import { similar_notes } from "../src/lib/server/similar.ts";
import { fresh_database, insert_note, insert_user } from "./test_db.ts";

let sql: postgres.Sql;
let owner_id: number;
/** The ids of a chain of MAX_THREAD + 10 notes, each replying to the one before, oldest first */
let chain: number[];

beforeAll(async () => {
	sql = fresh_database();
	owner_id = await insert_user(sql, "threader");
	chain = [];
	await sql.begin(async (tx) => {
		let parent: number | null = null;
		for (let i = 0; i < MAX_THREAD + 10; i++) {
			const [note]: { id: number }[] = await tx`
				INSERT INTO pkm.notes (owner_id, birth_time, parent_id, format, body)
				VALUES (${owner_id}, ${new Date(Date.UTC(2020, 0, 1, 0, i))}, ${parent}, 'text', ${`note ${i}`})
				RETURNING id
			`;
			parent = note!.id;
			chain.push(parent);
		}
	});
}, 60_000);

afterAll(async () => {
	await sql?.end();
});

describe("thread_members", () => {
	it("gives each note's whole thread, oldest first, and nothing for another owner's", async () => {
		const other = await insert_note(sql, await insert_user(sql, "other"), "theirs");
		const threads = await thread_members(sql, owner_id, [chain[5]!, other]);
		expect(threads.get(chain[5]!)?.map((m) => m.id)).toEqual(chain);
		expect(threads.has(other)).toBe(false);
	});
});

describe("similar_notes", () => {
	it("finds the notes which have at least two of the draft's words, the likest first", async () => {
		const [both] = await Promise.all(["tomatoes need sunlight", "sunlight fades paint"].map((body) => insert_note(sql, owner_id, body)));
		const all  = await insert_note(sql, owner_id, "tomatoes need more sunlight in greenhouses");
		const gone = await insert_note(sql, owner_id, "tomatoes, sunlight, greenhouses");
		await delete_note(sql, owner_id, gone);
		const similar = await similar_notes(sql, owner_id, "greenhouses give tomatoes sunlight");
		expect(similar.map((n) => n.id)).toEqual([all, both]);
	});
});

describe("thread_reply_to", () => {
	it("is the root, though an older note is below it", async () => {
		const older = await insert_note(sql, owner_id, "older");
		const root  = await insert_note(sql, owner_id, "root");
		await move_note(sql, owner_id, older, root);
		expect((await get_thread(sql, owner_id, older, [])).first.id).toBe(older);
		expect(await thread_reply_to(sql, owner_id, older)).toBe(root);
	});

	it("is the note nearest to a deleted root which isn't deleted, until none is left", async () => {
		const deep = await insert_note(sql, owner_id, "deep, and the oldest");
		const root = await insert_note(sql, owner_id, "root");
		const a    = await insert_note(sql, owner_id, "a", "text", root);
		const b    = await insert_note(sql, owner_id, "b", "text", root);
		await move_note(sql, owner_id, deep, a);
		await delete_note(sql, owner_id, root);
		expect(await thread_reply_to(sql, owner_id, deep)).toBe(a);
		await delete_note(sql, owner_id, a);
		expect(await thread_reply_to(sql, owner_id, root)).toBe(b);
		await delete_note(sql, owner_id, b);
		expect(await thread_reply_to(sql, owner_id, b)).toBe(deep);
		await delete_note(sql, owner_id, deep);
		await expect(thread_reply_to(sql, owner_id, root)).rejects.toThrow(NoteNotFoundError);
	});
});

describe("get_thread", () => {
	it("shows the MAX_THREAD notes around the note, and where the rest are", async () => {
		// Centered on the note, as far as the thread allows
		const page = await get_thread(sql, owner_id, chain[505]!, []);
		expect(page.notes).toHaveLength(MAX_THREAD);
		expect(page.notes[0]!.id).toBe(chain[5]);
		expect([page.before, page.after]).toEqual([5, 5]);
		expect(page.first.id).toBe(chain[0]);
		expect(page.end.id).toBe(chain.at(-1));
		expect(page.root_id).toBe(chain[0]);
		expect([page.previous_id, page.next_id]).toEqual([chain[0], chain[1009]]);
	});

	it("keeps the window inside the thread at its end", async () => {
		const page = await get_thread(sql, owner_id, chain.at(-1)!, []);
		expect(page.notes.at(-1)!.id).toBe(chain.at(-1));
		expect([page.before, page.after]).toEqual([10, 0]);
		expect(page.next_id).toBeNull();
	});

	it("has the orders which an outline gave to its notes' replies", async () => {
		const root = await insert_note(sql, owner_id, "root");
		const a    = await insert_note(sql, owner_id, "a", "text", root);
		const b    = await insert_note(sql, owner_id, "b", "text", root);
		await sql`INSERT INTO pkm.child_orders (parent_id, child_ids, skipped_levels) VALUES (${root}, ${[b, a]}::int[], ${[1, 0]}::int[])`;
		expect((await get_thread(sql, owner_id, a, [])).orders).toEqual([{ parent_id: root, child_ids: [b, a], skipped_levels: [1, 0] }]);
	});

	it("links to pages which show the parts right next to it", async () => {
		// 100 at a time: the last page shows chain[910..1010)
		const page = await get_thread(sql, owner_id, chain.at(-1)!, [], 100);
		expect(page.notes[0]!.id).toBe(chain[910]);
		const previous = await get_thread(sql, owner_id, page.previous_id!, [], 100);
		expect([previous.notes[0]!.id, previous.notes.at(-1)!.id]).toEqual([chain[810], chain[909]]);
		const next = await get_thread(sql, owner_id, previous.next_id!, [], 100);
		expect(next.notes[0]!.id).toBe(chain[910]);
	});

	it("gives the whole thread when asked to", async () => {
		const page = await get_thread(sql, owner_id, chain[505]!, [], Infinity);
		expect(page.notes).toHaveLength(chain.length);
		expect([page.previous_id, page.next_id]).toEqual([null, null]);
	});
});

describe("find_related", () => {
	it("also sends the notes asked for, as the parent a note was moved from, counted afresh", async () => {
		const parent = await insert_note(sql, owner_id, "a parent");
		const reply = await insert_note(sql, owner_id, "its reply", "text", parent);
		await move_note(sql, owner_id, reply, null);
		const related = await find_related(sql, owner_id, [await get_note(sql, owner_id, reply)], [], [parent]);
		expect(Object.keys(related.notes)).toEqual([String(parent)]);
		expect(related.notes[parent]?.reply_count).toBe(0);
	});
});

describe("move_note", () => {
	it("says which note the note replied to before", async () => {
		const first  = await insert_note(sql, owner_id, "first parent");
		const second = await insert_note(sql, owner_id, "second parent");
		const note   = await insert_note(sql, owner_id, "a note", "text", first);
		const moved  = await move_note(sql, owner_id, note, second);
		expect(moved.previous_parent_id).toBe(first);
		expect(moved.note.parent_id).toBe(second);
	});

	// The schema refuses the cycle; move_note says so with its own error, which
	// needs PostgreSQL's error to be of the PostgresError that notes.ts imports
	it("refuses to move a note under one of its replies, with ThreadCycleError", async () => {
		const root  = await insert_note(sql, owner_id, "root");
		const reply = await insert_note(sql, owner_id, "reply", "text", root);
		await expect(move_note(sql, owner_id, root, reply)).rejects.toBeInstanceOf(ThreadCycleError);
	});
});

describe("delete_note", () => {
	it("leaves the note's replies replying to it, and the note missing to all else", async () => {
		const parent = await insert_note(sql, owner_id, "a parent");
		const note   = await insert_note(sql, owner_id, "deleted soon", "text", parent);
		const reply  = await insert_note(sql, owner_id, "a reply to it", "text", note);
		expect(await delete_note(sql, owner_id, note)).toEqual({ parent_id: parent });

		const kept = await get_note(sql, owner_id, reply);
		expect(kept.parent_id).toBe(note);
		expect((await get_note(sql, owner_id, parent)).reply_count).toBe(0);
		expect((await find_related(sql, owner_id, [kept], [])).notes).toEqual({});
		const listed = (await list_notes(sql, owner_id, { query: null, before: null, limit: MAX_PAGE, origins: [] })).notes.map((n) => n.id);
		expect(listed).toContain(reply);
		expect(listed).not.toContain(note);
		for (const attempt of [
			() => get_note(sql, owner_id, note),
			() => delete_note(sql, owner_id, note),
			() => edit_note(sql, owner_id, note, { body: "changed", expected_revision: 1, agent: null }),
			() => move_note(sql, owner_id, note, null),
			() => move_note(sql, owner_id, reply, note),
			() => create_note(sql, owner_id, { body: "another reply", format: "text", parent_id: note, agent: null }),
		]) {
			await expect(attempt()).rejects.toThrow(NoteNotFoundError);
		}
	});

	it("leaves a deleted note in its thread only while a note below it isn't deleted", async () => {
		// root, then a with b below it, and c with d below it, all replying to
		// it; then e, and f replying to e
		const root = await insert_note(sql, owner_id, "root");
		const a    = await insert_note(sql, owner_id, "a", "text", root);
		const b    = await insert_note(sql, owner_id, "b", "text", a);
		const c    = await insert_note(sql, owner_id, "c", "text", root);
		const d    = await insert_note(sql, owner_id, "d", "text", c);
		const e    = await insert_note(sql, owner_id, "e", "text", root);
		const f    = await insert_note(sql, owner_id, "f", "text", e);
		for (const id of [root, a, c, d, f]) {
			await delete_note(sql, owner_id, id);
		}

		const members = (await thread_members(sql, owner_id, [b])).get(b)!;
		expect(members.map((m) => [m.id, m.deleted])).toEqual([[root, true], [a, true], [b, false], [e, false]]);
		for (const id of [b, root]) {
			const page = await get_thread(sql, owner_id, id, []);
			expect(page.notes.map((n) => n.id)).toEqual([b, e]);
			expect(page.deleted).toEqual([
				{ id: root, birth_time: members[0]!.birth_time, parent_id: null, deleted: true },
				{ id: a,    birth_time: members[1]!.birth_time, parent_id: root, deleted: true },
			]);
			expect([page.first.id, page.end.id, page.root_id]).toEqual([root, e, root]);
		}

		await expect(get_thread(sql, owner_id, c, [])).rejects.toThrow(NoteNotFoundError);
		expect(await shown_above(sql, owner_id, d)).toBe(root);
		expect(await shown_above(sql, owner_id, f)).toBe(e);
		expect(await shown_above(sql, owner_id, 999_999_999)).toBeNull();
	});

	it("leaves deleted notes out of the counts around a part of a thread, but not what they reply to", async () => {
		const links: number[] = [];
		for (let i = 0; i < 6; i++) {
			links.push(await insert_note(sql, owner_id, `link ${i}`, "text", links.at(-1) ?? null));
		}
		await delete_note(sql, owner_id, links[1]!);
		await delete_note(sql, owner_id, links[3]!);
		// Three at a time: the deleted links[3], links[4], and links[5]
		const page = await get_thread(sql, owner_id, links[5]!, [], 3);
		expect([page.deleted.map((d) => d.id), page.notes.map((n) => n.id)]).toEqual([[links[3]], [links[4], links[5]]]);
		expect([page.before, page.after]).toEqual([2, 0]);
		expect(Object.keys(page.related.notes)).toEqual([String(links[2])]);
	});
});
