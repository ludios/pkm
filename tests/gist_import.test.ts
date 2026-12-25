import { A } from "ayy";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { import_gist, type Gist, type GistComment } from "../src/lib/server/gist.ts";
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

/** @returns the ids of what the notes imported from the gist's comments reply to, in the order of GitHub's ids */
async function parents(of: Gist): Promise<(number | null)[]> {
	const rows = await sql`
		SELECT n.parent_id
		FROM pkm.gist_comments AS c JOIN pkm.notes AS n ON n.id = c.note_id
		WHERE c.gist_id = ${of.id}
		ORDER BY c.id
	`;
	return rows.map((row) => row["parent_id"] as number | null);
}

describe("import_gist", () => {
	it("makes a thread of replies to the gist's note, and later adds only the comments written since", async () => {
		const g = gist(1);
		const first = await import_gist(sql, owner_id, { gist: g, comments: comments(g, 2) });
		expect(first).toMatchObject({ imported: 2, already: 0 });
		const again = await import_gist(sql, owner_id, { gist: g, comments: comments(g, 3) });
		expect(again).toEqual({ root_id: first.root_id, imported: 1, already: 2 });
		A(first.root_id !== null);
		expect((await bodies(first.root_id)).slice(1)).toEqual(["comment 1", "comment 2", "comment 3"]);
		expect(await parents(g)).toEqual([first.root_id, first.root_id, first.root_id]);
	});

	it("gives the gist's note and each comment's their URLs on GitHub as where they came from", async () => {
		const g = gist(5);
		const { root_id } = await import_gist(sql, owner_id, { gist: g, comments: comments(g, 1) });
		A(root_id !== null);
		const members = (await thread_members(sql, owner_id, [root_id])).get(root_id)!;
		const source_urls = new Map((await get_notes(sql, owner_id, members.map((m) => m.id))).map((n) => [n.id, n.source_url]));
		expect(members.map((m) => source_urls.get(m.id))).toEqual([g.html_url, `${g.html_url}?permalink_comment_id=5001#gistcomment-5001`]);
	});

	it("doesn't bring back a comment whose note was deleted, and adds new ones to the gist's note even if it's deleted", async () => {
		const g = gist(2);
		const { root_id } = await import_gist(sql, owner_id, { gist: g, comments: comments(g, 2) });
		A(root_id !== null);
		const members = (await thread_members(sql, owner_id, [root_id])).get(root_id)!;
		await delete_note(sql, owner_id, members[1]!.id);
		expect(await import_gist(sql, owner_id, { gist: g, comments: comments(g, 2) })).toMatchObject({ imported: 0, already: 2 });
		await delete_note(sql, owner_id, root_id);
		expect(await import_gist(sql, owner_id, { gist: g, comments: comments(g, 3) })).toEqual({ root_id, imported: 1, already: 2 });
		expect(await parents(g)).toEqual([root_id, root_id, root_id]);
	});

	it("starts a thread with the first new comment if the row of the gist's note was removed", async () => {
		const g = gist(4);
		const { root_id } = await import_gist(sql, owner_id, { gist: g, comments: [] });
		await sql`DELETE FROM pkm.notes WHERE id = ${root_id}`;
		expect(await import_gist(sql, owner_id, { gist: g, comments: comments(g, 3) })).toEqual({ root_id: null, imported: 3, already: 0 });
		const [row] = await sql`SELECT note_id FROM pkm.gist_comments WHERE id = ${comments(g, 1)[0]!.id}`;
		expect(await parents(g)).toEqual([null, row!["note_id"], row!["note_id"]]);
	});

	it("adds new comments to the gist's note after it moved into another thread", async () => {
		const g = gist(3);
		const { root_id } = await import_gist(sql, owner_id, { gist: g, comments: comments(g, 1) });
		A(root_id !== null);
		const elsewhere = await insert_note(sql, owner_id, "another thread");
		await move_note(sql, owner_id, root_id, elsewhere);
		await insert_note(sql, owner_id, "newer, in the other thread", "text", elsewhere);
		const again = await import_gist(sql, owner_id, { gist: g, comments: comments(g, 2) });
		expect(again).toMatchObject({ root_id, imported: 1, already: 1 });
		expect(await parents(g)).toEqual([root_id, root_id]);
	});

	it("imports a comment written in the gist's second, and one GitHub listed twice once", async () => {
		const g = gist(6);
		const [comment] = comments(g, 1);
		const prompt = { ...comment!, id: 6100, created_at: g.created_at, body: "first!" };
		expect(await import_gist(sql, owner_id, { gist: g, comments: [prompt, comment!, comment!] })).toMatchObject({ imported: 2, already: 1 });
	});
});
