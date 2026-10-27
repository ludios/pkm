// Model-output: Claude Opus 5.5

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { fresh_database, insert_user } from "./test_db.ts";

let sql: postgres.Sql;
let viewer_id: number;

beforeAll(async () => {
	sql = fresh_database();
	viewer_id = await insert_user(sql, "reader");
}, 60_000);

afterAll(async () => {
	await sql?.end();
});

/**
 * @param body the note's plain text
 * @returns the new note's id; the note belongs to the viewer
 */
async function insert_note(body: string): Promise<number> {
	const [row] = await sql`
		INSERT INTO pkm.notes (owner_id, format, body)
		VALUES (${viewer_id}, 'text', ${body})
		RETURNING id
	`;
	return row!["id"];
}

describe("viewings", () => {
	it("records a page load as rows sharing a view_time, and notes__as_of shows what was seen", async () => {
		const quote = await insert_note("the transcluded note, before editing");
		const host  = await insert_note(`see https://pkm.example/n/${quote}`);
		await sql`
			INSERT INTO pkm.viewings (viewer_id, note_id, via)
			VALUES (${viewer_id}, ${host}, 1), (${viewer_id}, ${quote}, 4)
		`;
		await sql`UPDATE pkm.notes SET body = 'the transcluded note, after editing' WHERE id = ${quote}`;

		const seen = await sql`
			SELECT viewings.note_id, viewings.via, shown.body
			FROM pkm.viewings
			JOIN LATERAL pkm.notes__as_of(viewings.view_time) AS shown ON shown.id = viewings.note_id
			WHERE viewings.viewer_id = ${viewer_id}
			AND viewings.view_time = (SELECT max(view_time) FROM pkm.viewings WHERE viewer_id = ${viewer_id})
			ORDER BY viewings.via
		`;
		expect(seen).toEqual([
			{ note_id: host,  via: 1, body: `see https://pkm.example/n/${quote}` },
			{ note_id: quote, via: 4, body: "the transcluded note, before editing" },
		]);
	});

	it("are deleted along with the note", async () => {
		const note_id = await insert_note("soon deleted");
		await sql`INSERT INTO pkm.viewings (viewer_id, note_id, via) VALUES (${viewer_id}, ${note_id}, 2)`;
		await sql`DELETE FROM pkm.notes WHERE id = ${note_id}`;
		const [row] = await sql`SELECT count(*)::int FROM pkm.viewings WHERE note_id = ${note_id}`;
		expect(row!["count"]).toBe(0);
	});

	it("rejects an unknown via", async () => {
		const note_id = await insert_note("shown somewhere odd");
		await expect(sql`INSERT INTO pkm.viewings (viewer_id, note_id, via) VALUES (${viewer_id}, ${note_id}, 5)`).rejects.toMatchObject({
			constraint_name: "viewings_via_check",
		});
	});

	it("forbids update and truncate", async () => {
		const note_id = await insert_note("seen once");
		await sql`INSERT INTO pkm.viewings (viewer_id, note_id, via) VALUES (${viewer_id}, ${note_id}, 1)`;
		await expect(sql`UPDATE pkm.viewings SET via = 2 WHERE note_id = ${note_id}`).rejects.toMatchObject({
			message: "cannot change row",
		});
		await expect(sql`TRUNCATE pkm.viewings`).rejects.toMatchObject({
			message: "truncate is forbidden",
		});
	});
});
