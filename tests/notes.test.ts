// Model-output: Claude Opus 5.5

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { NoteNotFoundError, delete_note, edit_note, list_revisions, move_note } from "../src/lib/server/notes.ts";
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

	it("forbids changing a deleted note, but lets it be undeleted", async () => {
		const parent = await insert_note(sql, owner_id, "a thread");
		const id     = await insert_note(sql, owner_id, "deleted soon", "text", parent);
		await sql`UPDATE pkm.notes SET delete_time = now() WHERE id = ${id}`;
		for (const assignment of [
			sql`body = 'changed'`,
			sql`parent_id = NULL`,
			sql`delete_time = delete_time + interval '1 day'`,
		]) {
			await expect(sql`UPDATE pkm.notes SET ${assignment} WHERE id = ${id}`).rejects.toMatchObject({
				message: "cannot change a deleted note",
			});
		}
		await sql`UPDATE pkm.notes SET delete_time = NULL WHERE id = ${id}`;
		await sql`UPDATE pkm.notes SET body = 'changed' WHERE id = ${id}`;
		expect(await sql`SELECT parent_id, body, delete_time FROM pkm.notes WHERE id = ${id}`).toEqual([{ parent_id: parent, body: "changed", delete_time: null }]);
	});

	it("rejects an unknown format", async () => {
		await expect(insert_note(sql, owner_id, "{\\rtf1}", "rtf")).rejects.toMatchObject({
			constraint_name: "notes_format_check",
		});
	});

	it("records the agent which wrote each revision", async () => {
		const id = await insert_note(sql, owner_id, "by the owner");
		await sql`UPDATE pkm.notes SET agent = 'claude-opus-5.5', body = 'by an agent' WHERE id = ${id}`;
		await sql`UPDATE pkm.notes SET agent = NULL, body = 'by the owner again' WHERE id = ${id}`;
		const revisions = await sql`
			SELECT DISTINCT revision, agent FROM pkm.notes_with_history WHERE id = ${id} ORDER BY revision
		`;
		expect(revisions).toEqual([
			{ revision: 1, agent: null },
			{ revision: 2, agent: "claude-opus-5.5" },
			{ revision: 3, agent: null },
		]);
	});

	it("forbids changing who wrote a revision", async () => {
		const id = await insert_note(sql, owner_id, "by the owner");
		await expect(sql`UPDATE pkm.notes SET agent = 'claude' WHERE id = ${id}`).rejects.toMatchObject({
			message: "cannot change agent without changing format or body",
		});
	});

	it("rejects an agent name which isn't lowercase words joined by - or .", async () => {
		const id = await insert_note(sql, owner_id, "by an agent");
		for (const agent of ["Claude", "an agent", "", "-", "..", "claude."]) {
			await expect(sql`UPDATE pkm.notes SET agent = ${agent}, body = ${agent} WHERE id = ${id}`).rejects.toMatchObject({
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
	it("lets a note move to another thread or out of one", async () => {
		const first  = await insert_note(sql, owner_id, "first thread");
		const second = await insert_note(sql, owner_id, "second thread");
		const note   = await insert_note(sql, owner_id, "belongs in the second", "text", first);
		await sql`UPDATE pkm.notes SET parent_id = ${second} WHERE id = ${note}`;
		expect((await sql`SELECT parent_id FROM pkm.notes WHERE id = ${note}`)[0]).toEqual({ parent_id: second });
		await sql`UPDATE pkm.notes SET parent_id = NULL WHERE id = ${note}`;
		expect((await sql`SELECT parent_id, revision FROM pkm.notes WHERE id = ${note}`)[0]).toEqual({ parent_id: null, revision: 1 });
	});

	it("forbids moving a note into its own replies", async () => {
		const root       = await insert_note(sql, owner_id, "root");
		const child      = await insert_note(sql, owner_id, "child", "text", root);
		const grandchild = await insert_note(sql, owner_id, "grandchild", "text", child);
		for (const parent_id of [root, child, grandchild]) {
			await expect(sql`UPDATE pkm.notes SET parent_id = ${parent_id} WHERE id = ${root}`).rejects.toMatchObject({
				message: `note ${root} cannot be among its own replies`,
			});
		}
	});

	it("forbids inserting notes which form a cycle", async () => {
		const [row] = await sql`SELECT max(id) + 100 AS next FROM pkm.notes`;
		const next: number = row!["next"];
		await expect(sql`
			INSERT INTO pkm.notes (id, owner_id, parent_id, format, body) OVERRIDING SYSTEM VALUE
			VALUES (${next}, ${owner_id}, ${next}, 'text', 'its own parent')
		`).rejects.toMatchObject({
			message: `note ${next} cannot be among its own replies`,
		});
		await expect(sql`
			INSERT INTO pkm.notes (id, owner_id, parent_id, format, body) OVERRIDING SYSTEM VALUE
			VALUES (${next}, ${owner_id}, ${next + 1}, 'text', 'one'), (${next + 1}, ${owner_id}, ${next}, 'text', 'two')
		`).rejects.toMatchObject({
			message: `note ${next} cannot be among its own replies`,
		});
	});

	it("fails a move under REPEATABLE READ which another move has made stale", async () => {
		const a = await insert_note(sql, owner_id, "a");
		const b = await insert_note(sql, owner_id, "b");
		await expect(sql.begin("isolation level repeatable read", async (tx) => {
			await tx`SELECT 1`;
			await sql`UPDATE pkm.notes SET parent_id = ${b} WHERE id = ${a}`;
			await tx`UPDATE pkm.notes SET parent_id = ${a} WHERE id = ${b}`;
		})).rejects.toMatchObject({
			code: "40001",
		});
	});

	it("forbids replying to another owner's note", async () => {
		const theirs = await insert_note(sql, other_user_id, "someone else's");
		await expect(insert_note(sql, owner_id, "a reply", "text", theirs)).rejects.toMatchObject({
			constraint_name: "notes_owner_id_parent_id_fkey",
		});
		const mine = await insert_note(sql, owner_id, "mine");
		await expect(sql`UPDATE pkm.notes SET parent_id = ${theirs} WHERE id = ${mine}`).rejects.toMatchObject({
			constraint_name: "notes_owner_id_parent_id_fkey",
		});
	});

	it("forbids removing the row of a note with replies", async () => {
		const root  = await insert_note(sql, owner_id, "root");
		const child = await insert_note(sql, owner_id, "child", "text", root);
		await expect(sql`DELETE FROM pkm.notes WHERE id = ${root}`).rejects.toMatchObject({
			constraint_name: "notes_owner_id_parent_id_fkey",
		});
		await sql`UPDATE pkm.notes SET parent_id = NULL WHERE id = ${child}`;
		await sql`DELETE FROM pkm.notes WHERE id = ${root}`;
	});
});

describe("list_revisions", () => {
	it("lists each revision once, with its agent and the time it was made, though a move saved the note again", async () => {
		const root = await insert_note(sql, owner_id, "a thread");
		const id   = await insert_note(sql, owner_id, "first");
		await edit_note(sql, owner_id, id, { body: "second", expected_revision: 1, agent: "claude" });
		await move_note(sql, owner_id, id, root);
		const [moved] = await sql`SELECT to_json(row_start) #>> '{}' AS row_start FROM pkm.notes WHERE id = ${id}`;
		await edit_note(sql, owner_id, id, { body: "third", expected_revision: 2, agent: null });

		const revisions = await list_revisions(sql, owner_id, id);
		expect(revisions).toMatchObject([
			{ revision: 1, format: "text", body: "first",  agent: null },
			{ revision: 2, format: "text", body: "second", agent: "claude" },
			{ revision: 3, format: "text", body: "third",  agent: null },
		]);
		expect(revisions[1]!.saved_time).not.toBe(moved!["row_start"]);
		const times = revisions.map((r) => Date.parse(r.saved_time));
		expect(times).toEqual(times.toSorted((a, b) => a - b));
	});

	it("lists a deleted note's revisions", async () => {
		const id = await insert_note(sql, owner_id, "gone soon");
		await delete_note(sql, owner_id, id);
		expect(await list_revisions(sql, owner_id, id)).toMatchObject([{ revision: 1, body: "gone soon" }]);
	});

	it("skips a revision which was replaced in the transaction which made it", async () => {
		const id = await sql.begin(async (tx) => {
			const [row] = await tx`
				INSERT INTO pkm.notes (owner_id, format, body) VALUES (${owner_id}, 'text', 'fleeting') RETURNING id
			`;
			await tx`UPDATE pkm.notes SET body = 'kept' WHERE id = ${row!["id"]}`;
			return row!["id"] as number;
		});
		expect(await list_revisions(sql, owner_id, id)).toMatchObject([{ revision: 2, body: "kept" }]);
	});

	it("treats another owner's note as missing", async () => {
		const theirs = await insert_note(sql, other_user_id, "someone else's");
		await expect(list_revisions(sql, owner_id, theirs)).rejects.toBeInstanceOf(NoteNotFoundError);
	});
});
