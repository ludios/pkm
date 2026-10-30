// Model-output: Claude Opus 5.5

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { MAX_THREAD, delete_note, find_related, get_note, get_thread, move_note, thread_ends, thread_members } from "../src/lib/server/notes.ts";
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

describe("thread_ends", () => {
	it("gives the newest note of each note's thread", async () => {
		const loner = await insert_note(sql, owner_id, "alone");
		expect(await thread_ends(sql, owner_id, [chain[5]!, loner])).toEqual(new Map([[chain[5]!, chain.at(-1)!], [loner, loner]]));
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
		expect([page.previous_id, page.next_id]).toEqual([chain[0], chain[1009]]);
	});

	it("keeps the window inside the thread at its end", async () => {
		const page = await get_thread(sql, owner_id, chain.at(-1)!, []);
		expect(page.notes.at(-1)!.id).toBe(chain.at(-1));
		expect([page.before, page.after]).toEqual([10, 0]);
		expect(page.next_id).toBeNull();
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

describe("move_note and delete_note", () => {
	it("say which note the note replied to before", async () => {
		const first = await insert_note(sql, owner_id, "first parent");
		const second = await insert_note(sql, owner_id, "second parent");
		const note = await insert_note(sql, owner_id, "a note", "text", first);
		const reply = await insert_note(sql, owner_id, "a reply to it", "text", note);
		const moved = await move_note(sql, owner_id, note, second);
		expect(moved.previous_parent_id).toBe(first);
		expect(moved.note.parent_id).toBe(second);
		expect(await delete_note(sql, owner_id, note)).toEqual({ moved: 1, parent_id: second });
		expect((await get_note(sql, owner_id, reply)).parent_id).toBe(second);
	});
});
