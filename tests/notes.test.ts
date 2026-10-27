// Model-output: Claude Opus 5.5

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { fresh_database, insert_user } from "./test_db.ts";

let sql: postgres.Sql;
let owner_id: number;
let other_user_id: number;

beforeAll(async () => {
	sql = fresh_database();
	owner_id      = await insert_user(sql, "writer");
	other_user_id = await insert_user(sql, "other");
}, 60_000);

afterAll(async () => {
	await sql?.end();
});

/**
 * @param body   the note's text, interpreted according to `format`
 * @param format 'text', 'markdown', or 'html'
 * @returns the new note's id
 */
async function insert_note(body: string, format = "text"): Promise<number> {
	const [row] = await sql`
		INSERT INTO pkm.notes (owner_id, format, body)
		VALUES (${owner_id}, ${format}, ${body})
		RETURNING id
	`;
	return row!["id"];
}

describe("notes", () => {
	it("can be edited, and notes__as_of shows the earlier version", async () => {
		const id = await insert_note("first draft");
		await sql`UPDATE pkm.notes SET format = 'markdown', body = '# second draft' WHERE id = ${id}`;

		const [current] = await sql`SELECT format, body FROM pkm.notes WHERE id = ${id}`;
		expect(current).toEqual({ format: "markdown", body: "# second draft" });
		// The time comes from SQL, not JS: postgres.js would round it to milliseconds,
		// which falls before the first version began.
		const old = await sql`
			SELECT old.format, old.body
			FROM pkm.notes_history AS first, pkm.notes__as_of(first.row_start) AS old
			WHERE first.id = ${id} AND old.id = ${id}
		`;
		expect(old).toEqual([{ format: "text", body: "first draft" }]);
	});

	it("counts a revision for each change to format or body, and none for a no-op", async () => {
		const id = await insert_note("v1");
		const revision = async () => (await sql`SELECT revision FROM pkm.notes WHERE id = ${id}`)[0]!["revision"];
		expect(await revision()).toBe(1);

		await sql`UPDATE pkm.notes SET body = 'v2' WHERE id = ${id}`;
		expect(await revision()).toBe(2);
		await sql`UPDATE pkm.notes SET format = 'markdown' WHERE id = ${id}`;
		expect(await revision()).toBe(3);
		await sql`UPDATE pkm.notes SET format = 'markdown', body = 'v2' WHERE id = ${id}`;
		expect(await revision()).toBe(3);
	});

	it("forbids choosing a revision", async () => {
		await expect(sql`
			INSERT INTO pkm.notes (owner_id, revision, format, body)
			VALUES (${owner_id}, 2, 'text', 'claims an earlier revision')
		`).rejects.toMatchObject({
			message: "a new note must have revision 1",
		});

		const id = await insert_note("v1");
		await expect(sql`UPDATE pkm.notes SET revision = 5, body = 'v2' WHERE id = ${id}`).rejects.toMatchObject({
			message: "cannot change revision",
		});
	});

	it("keeps an imported note's birth_time", async () => {
		const [row] = await sql`
			INSERT INTO pkm.notes (owner_id, birth_time, format, body)
			VALUES (${owner_id}, '2019-05-01T12:00:00Z', 'text', 'from elsewhere')
			RETURNING birth_time
		`;
		expect(row!["birth_time"]).toEqual(new Date("2019-05-01T12:00:00Z"));
	});

	it("forbids changing id, owner_id, or birth_time", async () => {
		const id = await insert_note("fixed facts");
		for (const assignment of [
			sql`id = DEFAULT`,
			sql`owner_id = ${other_user_id}`,
			sql`birth_time = birth_time - interval '1 day'`,
		]) {
			await expect(sql`UPDATE pkm.notes SET ${assignment} WHERE id = ${id}`).rejects.toMatchObject({
				message: "cannot change id, owner_id, or birth_time",
			});
		}
	});

	it("rejects an unknown format", async () => {
		await expect(insert_note("{\\rtf1}", "rtf")).rejects.toMatchObject({
			constraint_name: "notes_format_check",
		});
	});

	it("forbids truncate", async () => {
		await expect(sql`TRUNCATE pkm.notes CASCADE`).rejects.toMatchObject({
			message: "truncate is forbidden",
		});
	});
});
