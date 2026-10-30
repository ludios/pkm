// Model-output: Claude Opus 5.5

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { import_gist, type Gist, type GistComment } from "../src/lib/server/gist.ts";
import { delete_note, move_note, thread_members } from "../src/lib/server/notes.ts";
import { fresh_database, insert_note, insert_user } from "./test_db.ts";

let sql: postgres.Sql;
let owner_id: number;

beforeAll(async () => {
	sql = fresh_database();
	owner_id = await insert_user(sql, "gister");
}, 60_000);

afterAll(async () => {
	await sql?.end();
});

/** @returns a gist with a URL of its own, `n` */
function gist(n: number): Gist {
	return {
		html_url:    `https://gist.github.com/someone/${n}`,
		description: `log ${n}`,
		created_at:  `2023-0${n}-01T00:00:00Z`,
		owner:       { login: "someone" },
		files:       {},
	};
}

/** @returns comments by the gist's owner, one an hour from the gist's time */
function comments(of: Gist, count: number): GistComment[] {
	return Array.from({ length: count }, (_, i) => ({
		created_at: new Date(Date.parse(of.created_at) + (i + 1) * 3_600_000).toISOString().replace(".000", ""),
		body:       `comment ${i + 1}`,
		user:       { login: "someone" },
	}));
}

/** @returns the bodies of the thread below the note, oldest first */
async function bodies(root_id: number): Promise<string[]> {
	const members = (await thread_members(sql, owner_id, [root_id])).get(root_id) ?? [];
	const rows = await sql`SELECT id, body FROM pkm.notes WHERE id = ANY (${members.map((m) => m.id)}::int[])`;
	const body_of = new Map(rows.map((r) => [r["id"] as number, r["body"] as string]));
	return members.map((m) => body_of.get(m.id)!);
}

describe("import_gist", () => {
	it("makes a thread, and later adds only the comments written since", async () => {
		const g = gist(1);
		const first = await import_gist(sql, owner_id, { gist: g, comments: comments(g, 2) });
		expect(first).toMatchObject({ imported: 2, already: 0 });
		const again = await import_gist(sql, owner_id, { gist: g, comments: comments(g, 3) });
		expect(again).toEqual({ root_id: first.root_id, imported: 1, already: 2 });
		expect((await bodies(first.root_id)).slice(1)).toEqual(["comment 1", "comment 2", "comment 3"]);
	});

	it("doesn't bring back a comment whose note was deleted, nor any when the gist's note was", async () => {
		const g = gist(2);
		const { root_id } = await import_gist(sql, owner_id, { gist: g, comments: comments(g, 2) });
		const members = (await thread_members(sql, owner_id, [root_id])).get(root_id)!;
		await delete_note(sql, owner_id, members[1]!.id);
		expect(await import_gist(sql, owner_id, { gist: g, comments: comments(g, 2) })).toMatchObject({ imported: 0, already: 2 });
		await delete_note(sql, owner_id, root_id);
		expect(await import_gist(sql, owner_id, { gist: g, comments: comments(g, 2) })).toMatchObject({ imported: 0, already: 2 });
	});

	it("continues below the gist's note after it moved into another thread", async () => {
		const g = gist(3);
		const { root_id } = await import_gist(sql, owner_id, { gist: g, comments: comments(g, 1) });
		const elsewhere = await insert_note(sql, owner_id, "another thread");
		await move_note(sql, owner_id, root_id, elsewhere);
		await insert_note(sql, owner_id, "newer, in the other thread", "text", elsewhere);
		const again = await import_gist(sql, owner_id, { gist: g, comments: comments(g, 2) });
		expect(again).toMatchObject({ root_id, imported: 1, already: 1 });
		const [row] = await sql`SELECT parent_id FROM pkm.notes WHERE body = 'comment 2' AND birth_time = ${comments(g, 2)[1]!.created_at}::timestamptz`;
		const members = (await thread_members(sql, owner_id, [root_id])).get(root_id)!;
		expect(row!["parent_id"]).toBe(members.find((m) => m.birth_time.startsWith("2023-03-01T01"))?.id);
	});
});
