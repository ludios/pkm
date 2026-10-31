// Model-output: Claude Opus 5.5

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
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

/**
 * @param id      GitHub's id for the gist
 * @param note_id the pkm.notes id it was imported as
 * @param gist    the gist object, by default a minimal one with the right id and a URL
 */
async function insert_gist(id: string, note_id: number | null, gist: object = { id, html_url: `https://gist.github.com/someone/${id}` }): Promise<void> {
	await sql`
		INSERT INTO pkm.gists (owner_id, id, note_id, gist)
		VALUES (${owner_id}, ${id}, ${note_id}, ${sql.json(gist as postgres.JSONValue)})
	`;
}

/**
 * @param gist_id the gist it's a comment on
 * @param id      GitHub's id for the comment
 * @param note_id the pkm.notes id it was imported as
 * @param comment the comment object, by default a minimal one with the right id
 */
async function insert_comment(gist_id: string, id: number, note_id: number | null, comment: object = { id, body: "hello" }): Promise<void> {
	await sql`
		INSERT INTO pkm.gist_comments (owner_id, gist_id, id, note_id, comment)
		VALUES (${owner_id}, ${gist_id}, ${id}, ${note_id}, ${sql.json(comment as postgres.JSONValue)})
	`;
}

describe("gists and gist_comments", () => {
	it("keep the gist and the comment when their notes are deleted", async () => {
		const gist_note    = await insert_note(sql, owner_id, "a gist");
		const comment_note = await insert_note(sql, owner_id, "hello", "text", gist_note);
		await insert_gist("a1", gist_note);
		await insert_comment("a1", 11, comment_note);
		await sql`DELETE FROM pkm.notes WHERE id = ${comment_note}`;
		await sql`DELETE FROM pkm.notes WHERE id = ${gist_note}`;
		expect(await sql`SELECT note_id FROM pkm.gists WHERE id = 'a1'`).toEqual([{ note_id: null }]);
		expect(await sql`SELECT note_id, comment ->> 'body' AS body FROM pkm.gist_comments WHERE id = 11`).toEqual([{ note_id: null, body: "hello" }]);
	});

	it("reject an object whose id is not the row's", async () => {
		const note_id = await insert_note(sql, owner_id, "a gist");
		const html_url = "https://gist.github.com/someone/b2";
		for (const gist of [{ id: "b3", html_url }, { html_url }, { id: null, html_url }]) {
			await expect(insert_gist("b2", note_id, gist)).rejects.toMatchObject({ constraint_name: "gists_check" });
		}
		await expect(insert_gist("b2", note_id, { id: "b2" })).rejects.toMatchObject({ column_name: "html_url" });
		await expect(insert_gist("b2", note_id, { id: "b2", html_url: "javascript:alert(1)" })).rejects.toMatchObject({ constraint_name: "gists_html_url_check" });
		await insert_gist("b2", note_id);
		for (const comment of [{ id: 3 }, {}, { id: "21x" }]) {
			await expect(insert_comment("b2", 21, note_id, comment)).rejects.toMatchObject({ constraint_name: "gist_comments_check" });
		}
	});

	it("reject a gist id which isn't GitHub's kind", async () => {
		const note_id = await insert_note(sql, owner_id, "a gist");
		for (const id of ["", "C5E7", "c5e7/x", "a".repeat(41)]) {
			await expect(insert_gist(id, note_id)).rejects.toMatchObject({ constraint_name: "gists_id_check" });
		}
	});

	it("must have a note when inserted", async () => {
		await expect(insert_gist("c1", null)).rejects.toMatchObject({ message: "a new gist must have a note" });
		await insert_gist("c1", await insert_note(sql, owner_id, "a gist"));
		await expect(insert_comment("c1", 31, null)).rejects.toMatchObject({ message: "a new comment must have a note" });
	});

	it("forbid changing a gist or a comment, or pointing at another note", async () => {
		const note_id = await insert_note(sql, owner_id, "a gist");
		const other   = await insert_note(sql, owner_id, "another");
		await insert_gist("d1", note_id);
		await insert_gist("d2", other);
		await insert_comment("d1", 41, await insert_note(sql, owner_id, "hello"));
		for (const assignment of [
			sql`owner_id = ${await insert_user(sql, "someone")}`,
			sql`id = 'd3'`,
			sql`gist = ${sql.json({ id: "d1", html_url: "https://gist.github.com/someone/d1", description: "edited" })}`,
			sql`note_id = ${await insert_note(sql, owner_id, "a third")}`,
		]) {
			await expect(sql`UPDATE pkm.gists SET ${assignment} WHERE id = 'd1'`).rejects.toMatchObject({
				message: "cannot change owner_id, id, or gist, or note_id except to NULL",
			});
		}
		for (const assignment of [
			sql`gist_id = 'd2'`,
			sql`id = 42`,
			sql`comment = ${sql.json({ id: 41, body: "edited" })}`,
			sql`note_id = ${other}`,
		]) {
			await expect(sql`UPDATE pkm.gist_comments SET ${assignment} WHERE id = 41`).rejects.toMatchObject({
				message: "cannot change owner_id, gist_id, id, or comment, or note_id except to NULL",
			});
		}
	});

	it("forbid a note of another owner", async () => {
		const theirs = await insert_note(sql, await insert_user(sql, "other"), "theirs");
		await expect(insert_gist("e1", theirs)).rejects.toMatchObject({ constraint_name: "gists_owner_id_note_id_fkey" });
		await insert_gist("e1", await insert_note(sql, owner_id, "a gist"));
		await expect(insert_comment("e1", 51, theirs)).rejects.toMatchObject({ constraint_name: "gist_comments_owner_id_note_id_fkey" });
	});

	it("take a gist's comments along when it's deleted", async () => {
		await insert_gist("f1", await insert_note(sql, owner_id, "a gist"));
		await insert_comment("f1", 61, await insert_note(sql, owner_id, "hello"));
		await sql`DELETE FROM pkm.gists WHERE id = 'f1'`;
		expect(await sql`SELECT FROM pkm.gist_comments WHERE id = 61`).toHaveLength(0);
	});

	it("forbid truncate", async () => {
		// gist_comments refers to gists, which can be truncated only along with it
		for (const tables of [sql`pkm.gists, pkm.gist_comments`, sql`pkm.gist_comments`]) {
			await expect(sql`TRUNCATE ${tables}`).rejects.toMatchObject({ message: "truncate is forbidden" });
		}
	});
});
