// Model-output: Claude Opus 5.5

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { fresh_database, insert_note, insert_user } from "./test_db.ts";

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

describe("notes", () => {
	it("can be edited, and notes__as_of shows the earlier version", async () => {
		const id = await insert_note(sql, owner_id, "first draft");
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
		const id = await insert_note(sql, owner_id, "v1");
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

		const id = await insert_note(sql, owner_id, "v1");
		for (const revision of [5, null]) {
			await expect(sql`UPDATE pkm.notes SET revision = ${revision}, body = 'v2' WHERE id = ${id}`).rejects.toMatchObject({
				message: "cannot change revision",
			});
		}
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
		const id = await insert_note(sql, owner_id, "fixed facts");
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
		await expect(insert_note(sql, owner_id, "{\\rtf1}", "rtf")).rejects.toMatchObject({
			constraint_name: "notes_format_check",
		});
	});

	it("rejects an agent name with spaces or capitals", async () => {
		const id = await insert_note(sql, owner_id, "by an agent");
		await sql`UPDATE pkm.notes SET agent = 'claude-opus-5.5', body = 'by an agent, edited' WHERE id = ${id}`;
		for (const agent of ["Claude", "an agent", ""]) {
			await expect(sql`UPDATE pkm.notes SET agent = ${agent} WHERE id = ${id}`).rejects.toMatchObject({
				constraint_name: "notes_agent_check",
			});
		}
	});

	it("forbids truncate", async () => {
		await expect(sql`TRUNCATE pkm.notes CASCADE`).rejects.toMatchObject({
			message: "truncate is forbidden",
		});
	});
});

describe("threads", () => {
	/**
	 * @param parent_id the pkm.notes id of the note being replied to
	 * @returns the new reply's id
	 */
	async function reply(parent_id: number, body: string): Promise<number> {
		const [row] = await sql`
			INSERT INTO pkm.notes (owner_id, parent_id, format, body)
			VALUES (${owner_id}, ${parent_id}, 'text', ${body})
			RETURNING id
		`;
		return row!["id"];
	}

	it("lets a note move to another thread or out of one", async () => {
		const first  = await insert_note(sql, owner_id, "first thread");
		const second = await insert_note(sql, owner_id, "second thread");
		const note   = await reply(first, "belongs in the second");
		await sql`UPDATE pkm.notes SET parent_id = ${second} WHERE id = ${note}`;
		await sql`UPDATE pkm.notes SET parent_id = NULL WHERE id = ${note}`;
		const [row] = await sql`SELECT parent_id, revision FROM pkm.notes WHERE id = ${note}`;
		expect(row).toEqual({ parent_id: null, revision: 1 });
	});

	it("forbids moving a note into its own replies", async () => {
		const root  = await insert_note(sql, owner_id, "root");
		const child = await reply(root, "child");
		const grandchild = await reply(child, "grandchild");
		for (const parent_id of [root, child, grandchild]) {
			await expect(sql`UPDATE pkm.notes SET parent_id = ${parent_id} WHERE id = ${root}`).rejects.toMatchObject({
				message: `note ${root} cannot move into its own replies`,
			});
		}
	});

	it("forbids replying to another owner's note", async () => {
		const theirs = await insert_note(sql, other_user_id, "someone else's");
		await expect(reply(theirs, "a reply")).rejects.toMatchObject({
			message: `note ${theirs} belongs to another owner`,
		});
		const mine = await insert_note(sql, owner_id, "mine");
		await expect(sql`UPDATE pkm.notes SET parent_id = ${theirs} WHERE id = ${mine}`).rejects.toMatchObject({
			message: `note ${theirs} belongs to another owner`,
		});
	});

	it("forbids deleting a note with replies", async () => {
		const root  = await insert_note(sql, owner_id, "root");
		const child = await reply(root, "child");
		await expect(sql`DELETE FROM pkm.notes WHERE id = ${root}`).rejects.toMatchObject({
			constraint_name: "notes_parent_id_fkey",
		});
		await sql`UPDATE pkm.notes SET parent_id = NULL WHERE id = ${child}`;
		await sql`DELETE FROM pkm.notes WHERE id = ${root}`;
	});
});
