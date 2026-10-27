// Model-output: Claude Opus 5.5

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { A } from "ayy";
import type postgres from "postgres";
import { fresh_database, insert_user } from "./test_db.ts";

let sql: postgres.Sql;
let owner_id: number;

beforeAll(async () => {
	sql = fresh_database();
	owner_id = await insert_user(sql, "planner");
}, 60_000);

afterAll(async () => {
	await sql?.end();
});

/**
 * @param body the note's plain text
 * @returns the new note's id; it is at revision 1
 */
async function insert_note(body: string): Promise<number> {
	const [row] = await sql`
		INSERT INTO pkm.notes (owner_id, format, body)
		VALUES (${owner_id}, 'text', ${body})
		RETURNING id
	`;
	return row!["id"];
}

/**
 * Record what the application's extractor found, as it would.
 *
 * @param db       pool or transaction to write with
 * @param note_id  a pkm.notes id
 * @param revision the revision which was read and scanned
 * @param dates    YYYY-MM-DD dates found in that revision
 */
async function record_scan(db: postgres.Sql | postgres.TransactionSql, note_id: number, revision: number, dates: string[]): Promise<void> {
	await db`INSERT INTO pkm.date_scans (note_id, note_revision) VALUES (${note_id}, ${revision})`;
	for (const date of dates) {
		await db`INSERT INTO pkm.date_mentions (note_id, date) VALUES (${note_id}, ${date})`;
	}
}

/**
 * @param note_id a pkm.notes id
 * @returns the cached dates for the note as sorted YYYY-MM-DD strings, or
 *          null if the note is waiting to be scanned
 */
async function cached_dates(note_id: number): Promise<string[] | null> {
	const [scan] = await sql`SELECT 1 FROM pkm.date_scans WHERE note_id = ${note_id}`;
	if (!scan) {
		return null;
	}
	const rows = await sql`SELECT date::text FROM pkm.date_mentions WHERE note_id = ${note_id} ORDER BY date`;
	return rows.map((row) => row["date"]);
}

describe("date_scans and date_mentions", () => {
	it("cache the dates of a note's current revision for the agenda", async () => {
		const note_id = await insert_note("dentist on the 30th, taxes in April");
		expect(await cached_dates(note_id)).toBeNull();
		await record_scan(sql, note_id, 1, ["2026-10-30", "2027-04-15"]);

		const agenda = await sql`
			SELECT notes.id, date_mentions.date::text
			FROM pkm.date_mentions
			JOIN pkm.notes ON notes.id = date_mentions.note_id
			WHERE notes.owner_id = ${owner_id}
			AND date_mentions.date >= '2026-10-01' AND date_mentions.date < '2026-11-01'
		`;
		expect(agenda).toEqual([{ id: note_id, date: "2026-10-30" }]);
	});

	it("are forgotten when the note changes, but not by a no-op update", async () => {
		const note_id = await insert_note("call mom 2026-11-01");
		await record_scan(sql, note_id, 1, ["2026-11-01"]);

		await sql`UPDATE pkm.notes SET body = body WHERE id = ${note_id}`;
		expect(await cached_dates(note_id)).toEqual(["2026-11-01"]);

		await sql`UPDATE pkm.notes SET body = 'call mom 2026-11-02' WHERE id = ${note_id}`;
		expect(await cached_dates(note_id)).toBeNull();
		const waiting = await sql`
			SELECT notes.id FROM pkm.notes
			LEFT JOIN pkm.date_scans ON date_scans.note_id = notes.id
			WHERE date_scans.note_id IS NULL AND notes.id = ${note_id}
		`;
		expect(waiting).toEqual([{ id: note_id }]);

		await record_scan(sql, note_id, 2, ["2026-11-02"]);
		expect(await cached_dates(note_id)).toEqual(["2026-11-02"]);
	});

	it("reject a scan of a revision which was replaced while scanning", async () => {
		const note_id = await insert_note("v1 mentions 2026-12-01");
		await sql`UPDATE pkm.notes SET body = 'v2 mentions nothing' WHERE id = ${note_id}`;
		await expect(record_scan(sql, note_id, 1, ["2026-12-01"])).rejects.toMatchObject({
			constraint_name: "date_scans_note_id_note_revision_fkey",
		});
	});

	it("are forgotten when the note changes just after the scan was written", async () => {
		const note_id = await insert_note("v1 mentions 2026-12-02");
		let edit: Promise<unknown> | undefined;
		await sql.begin(async (tx) => {
			await record_scan(tx, note_id, 1, ["2026-12-02"]);
			edit = sql`UPDATE pkm.notes SET body = 'v2 mentions nothing' WHERE id = ${note_id}`.execute();
			// The edit must wait for the lock which the foreign key check took
			for (let attempt = 0; ; attempt++) {
				A.lt(attempt, 200, "the edit never waited on a lock");
				const [blocked] = await sql`SELECT count(*)::int FROM pg_stat_activity WHERE wait_event_type = 'Lock'`;
				if (blocked!["count"] > 0) {
					break;
				}
				await new Promise((resolve) => setTimeout(resolve, 10));
			}
		});
		await edit;
		expect(await cached_dates(note_id)).toBeNull();
	});

	it("are deleted along with the note", async () => {
		const note_id = await insert_note("soon deleted 2026-12-03");
		await record_scan(sql, note_id, 1, ["2026-12-03"]);
		await sql`DELETE FROM pkm.notes WHERE id = ${note_id}`;
		const [row] = await sql`SELECT count(*)::int FROM pkm.date_mentions WHERE note_id = ${note_id}`;
		expect(row!["count"]).toBe(0);
	});

	it("forbid update and truncate", async () => {
		const note_id = await insert_note("on 2026-12-04");
		await record_scan(sql, note_id, 1, ["2026-12-04"]);
		await expect(sql`UPDATE pkm.date_scans SET scan_time = now() WHERE note_id = ${note_id}`).rejects.toMatchObject({
			message: "cannot change row",
		});
		await expect(sql`UPDATE pkm.date_mentions SET date = date + 1 WHERE note_id = ${note_id}`).rejects.toMatchObject({
			message: "cannot change row",
		});
		for (const table of ["date_scans", "date_mentions"]) {
			await expect(sql`TRUNCATE ${sql("pkm." + table)} CASCADE`).rejects.toMatchObject({
				message: "truncate is forbidden",
			});
		}
	});
});
