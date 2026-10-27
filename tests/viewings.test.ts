// Model-output: Claude Opus 5.5

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { fresh_database, insert_user, wait_until_blocked } from "./test_db.ts";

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

/**
 * Read a note and record that it was shown, as the application would.
 *
 * @param db      pool or transaction; rows written in one transaction share a view_time
 * @param note_id a pkm.notes id
 * @param via     1 = its own page, 2 = a timeline, 3 = the agenda, 4 = transcluded
 * @returns the body which was shown
 */
async function show_note(db: postgres.Sql | postgres.TransactionSql, note_id: number, via: number): Promise<string> {
	const [note] = await db`SELECT revision, body FROM pkm.notes WHERE id = ${note_id}`;
	await db`
		INSERT INTO pkm.viewings (viewer_id, note_id, note_revision, via)
		VALUES (${viewer_id}, ${note_id}, ${note!["revision"]}, ${via})
	`;
	return note!["body"];
}

/**
 * @param note_ids pkm.notes ids
 * @returns the viewer's viewings of those notes, with the body each one showed
 */
async function viewings_of(note_ids: number[]): Promise<postgres.RowList<postgres.Row[]>> {
	return await sql`
		SELECT viewings.note_id, viewings.via, shown.body
		FROM pkm.viewings
		JOIN LATERAL (
			SELECT body FROM pkm.notes_with_history
			WHERE id = viewings.note_id AND revision = viewings.note_revision
			LIMIT 1
		) AS shown ON TRUE
		WHERE viewings.viewer_id = ${viewer_id} AND viewings.note_id = ANY(${note_ids})
		ORDER BY viewings.view_time, viewings.via
	`;
}

describe("viewings", () => {
	it("record a page load as rows sharing a view_time, each naming the revision shown", async () => {
		const quote = await insert_note("the transcluded note, before editing");
		const host  = await insert_note(`see https://pkm.example/n/${quote}`);
		await sql.begin(async (tx) => {
			await show_note(tx, host, 1);
			await show_note(tx, quote, 4);
		});
		await sql`UPDATE pkm.notes SET body = 'the transcluded note, after editing' WHERE id = ${quote}`;

		const [shared] = await sql`SELECT count(DISTINCT view_time)::int FROM pkm.viewings WHERE note_id IN (${host}, ${quote})`;
		expect(shared!["count"]).toBe(1);
		expect(await viewings_of([host, quote])).toEqual([
			{ note_id: host,  via: 1, body: `see https://pkm.example/n/${quote}` },
			{ note_id: quote, via: 4, body: "the transcluded note, before editing" },
		]);
	});

	it("name the revision shown while an edit which began earlier is uncommitted", async () => {
		const note_id = await insert_note("committed body");
		const writer = await sql.reserve();
		try {
			await writer`BEGIN`;
			await writer`UPDATE pkm.notes SET body = 'body committed after the viewing' WHERE id = ${note_id}`;
			// Reads the committed body, then the foreign key check waits for the edit
			const shown = show_note(sql, note_id, 1);
			await wait_until_blocked(sql);
			await writer`COMMIT`;
			expect(await shown).toBe("committed body");
		} finally {
			writer.release();
		}
		expect(await viewings_of([note_id])).toEqual([{ note_id, via: 1, body: "committed body" }]);
	});

	it("keep one row for a note shown the same way twice on a page", async () => {
		const note_id = await insert_note("transcluded into two notes");
		await sql`
			INSERT INTO pkm.viewings (viewer_id, note_id, note_revision, via)
			VALUES (${viewer_id}, ${note_id}, 1, 4), (${viewer_id}, ${note_id}, 1, 4)
			ON CONFLICT DO NOTHING
		`;
		expect(await viewings_of([note_id])).toEqual([{ note_id, via: 4, body: "transcluded into two notes" }]);
	});

	it("are deleted along with the note", async () => {
		const note_id = await insert_note("soon deleted");
		await show_note(sql, note_id, 2);
		await sql`DELETE FROM pkm.notes WHERE id = ${note_id}`;
		const [row] = await sql`SELECT count(*)::int FROM pkm.viewings WHERE note_id = ${note_id}`;
		expect(row!["count"]).toBe(0);
	});

	it("reject an unknown via", async () => {
		const note_id = await insert_note("shown somewhere odd");
		await expect(show_note(sql, note_id, 5)).rejects.toMatchObject({
			constraint_name: "viewings_via_check",
		});
	});

	it("forbid update and truncate", async () => {
		const note_id = await insert_note("seen once");
		await show_note(sql, note_id, 1);
		await expect(sql`UPDATE pkm.viewings SET via = 2 WHERE note_id = ${note_id}`).rejects.toMatchObject({
			message: "cannot change row",
		});
		await expect(sql`TRUNCATE pkm.viewings`).rejects.toMatchObject({
			message: "truncate is forbidden",
		});
	});
});
