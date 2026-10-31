// Model-output: Claude Opus 5.5

import { A } from "ayy";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { gist_body, import_gist, type Gist, type GistComment } from "../src/lib/server/gist.ts";
import { delete_note, get_notes, move_note, thread_members } from "../src/lib/server/notes.ts";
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

/** @returns a gist with an id and a URL of its own, `n` */
function gist(n: number): Gist {
	return {
		id:          `${n}`,
		html_url:    `https://gist.github.com/someone/${n}`,
		description: `log ${n}`,
		created_at:  `2023-0${n}-01T00:00:00Z`,
		owner:       { login: "someone" },
		files:       {},
	};
}

/** @returns comments by the gist's owner, one an hour from the gist's time, with ids unlike other gists' */
function comments(of: Gist, count: number): GistComment[] {
	return Array.from({ length: count }, (_, i) => ({
		id:         Number(of.id) * 1000 + i + 1,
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
		A(first.root_id !== null);
		expect((await bodies(first.root_id)).slice(1)).toEqual(["comment 1", "comment 2", "comment 3"]);
	});

	it("gives the gist's note and each comment's their URLs on GitHub as where they came from", async () => {
		const g = gist(5);
		const { root_id } = await import_gist(sql, owner_id, { gist: g, comments: comments(g, 1) });
		A(root_id !== null);
		const members = (await thread_members(sql, owner_id, [root_id])).get(root_id)!;
		const orig = new Map((await get_notes(sql, owner_id, members.map((m) => m.id))).map((n) => [n.id, n.orig]));
		expect(members.map((m) => orig.get(m.id))).toEqual([g.html_url, `${g.html_url}?permalink_comment_id=5001#gistcomment-5001`]);
	});

	it("doesn't bring back a comment whose note was deleted, nor the gist's note, and goes on below the comments left", async () => {
		const g = gist(2);
		const { root_id } = await import_gist(sql, owner_id, { gist: g, comments: comments(g, 2) });
		A(root_id !== null);
		const members = (await thread_members(sql, owner_id, [root_id])).get(root_id)!;
		await delete_note(sql, owner_id, members[1]!.id);
		expect(await import_gist(sql, owner_id, { gist: g, comments: comments(g, 2) })).toMatchObject({ imported: 0, already: 2 });
		await delete_note(sql, owner_id, root_id);
		expect(await import_gist(sql, owner_id, { gist: g, comments: comments(g, 3) })).toEqual({ root_id: null, imported: 1, already: 2 });
		const [row] = await sql`SELECT parent_id FROM pkm.notes WHERE id = (SELECT note_id FROM pkm.gist_comments WHERE id = ${comments(g, 3)[2]!.id})`;
		expect(row!["parent_id"]).toBe(members[2]!.id);
	});

	it("continues below the gist's note after it moved into another thread", async () => {
		const g = gist(3);
		const { root_id } = await import_gist(sql, owner_id, { gist: g, comments: comments(g, 1) });
		A(root_id !== null);
		const elsewhere = await insert_note(sql, owner_id, "another thread");
		await move_note(sql, owner_id, root_id, elsewhere);
		await insert_note(sql, owner_id, "newer, in the other thread", "text", elsewhere);
		const again = await import_gist(sql, owner_id, { gist: g, comments: comments(g, 2) });
		expect(again).toMatchObject({ root_id, imported: 1, already: 1 });
		const [row] = await sql`SELECT parent_id FROM pkm.notes WHERE body = 'comment 2' AND birth_time = ${comments(g, 2)[1]!.created_at}::timestamptz`;
		const members = (await thread_members(sql, owner_id, [root_id])).get(root_id)!;
		expect(row!["parent_id"]).toBe(members.find((m) => m.birth_time.startsWith("2023-03-01T01"))?.id);
	});

	it("goes on from a thread which an import made before it kept gists, and the comments it brought in", async () => {
		const g = gist(4);
		const [c1, c2, c3] = comments(g, 3);
		/** @returns a note written at `time`, as the import used to write them */
		const legacy = async (time: string, body: string, parent_id: number | null) => (await sql`
			INSERT INTO pkm.notes (owner_id, birth_time, parent_id, format, body)
			VALUES (${owner_id}, ${time}, ${parent_id}, 'markdown', ${body})
			RETURNING id
		`)[0]!["id"] as number;
		const root  = await legacy(g.created_at, gist_body(g), null);
		const first = await legacy(c1!.created_at, c1!.body, root);
		await delete_note(sql, owner_id, await legacy(c2!.created_at, c2!.body, first));

		expect(await import_gist(sql, owner_id, { gist: g, comments: [c1!, c2!, c3!] })).toEqual({ root_id: root, imported: 1, already: 2 });
		const recorded = await sql`SELECT id::int, note_id FROM pkm.gist_comments WHERE gist_id = ${g.id} ORDER BY id`;
		const third = recorded[2]!["note_id"] as number;
		expect(recorded).toEqual([{ id: c1!.id, note_id: first }, { id: c2!.id, note_id: null }, { id: c3!.id, note_id: third }]);
		expect(await bodies(root)).toEqual([gist_body(g), "comment 1", "comment 3"]);
		expect(await import_gist(sql, owner_id, { gist: g, comments: [c1!, c2!, c3!] })).toEqual({ root_id: root, imported: 0, already: 3 });
	});
});
