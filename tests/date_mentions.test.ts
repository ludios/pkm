// Model-output: Claude Opus 5.5

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { fresh_database, insert_note, insert_user } from "./test_db.ts";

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
 * Record what the application's extractor found, as it would: in one
 * transaction, then deleting the scans of earlier revisions.
 *
 * @param note_id  a pkm.notes id
 * @param revision the revision which was read and scanned
 * @param dates    YYYY-MM-DD dates found in that revision
 */
async function record_scan(note_id: number, revision: number, dates: string[]): Promise<void> {
	await sql.begin(async (tx) => {
		await tx`INSERT INTO pkm.date_scans (note_id, note_revision) VALUES (${note_id}, ${revision})`;
		for (const date of dates) {
			await tx`INSERT INTO pkm.date_mentions (note_id, note_revision, date) VALUES (${note_id}, ${revision}, ${date})`;
		}
		await tx`DELETE FROM pkm.date_scans WHERE note_id = ${note_id} AND note_revision < ${revision}`;
	});
}

/**
 * @param from first YYYY-MM-DD date of the range
 * @param to   last YYYY-MM-DD date of the range
 * @returns the owner's agenda in that range, as (note id, YYYY-MM-DD date) pairs
 */
async function agenda(from: string, to: string): Promise<postgres.RowList<postgres.Row[]>> {
	return await sql`
		SELECT notes.id, date_mentions.date::text
		FROM pkm.date_mentions
		JOIN pkm.notes ON notes.id = date_mentions.note_id AND notes.revision = date_mentions.note_revision
		WHERE notes.owner_id = ${owner_id}
		AND date_mentions.date >= ${from} AND date_mentions.date <= ${to}
		ORDER BY date_mentions.date, notes.id
	`;
}

/**
 * @param note_id a pkm.notes id
 * @returns whether the note has no scan of its current revision
 */
async function is_waiting(note_id: number): Promise<boolean> {
	const rows = await sql`
		SELECT FROM pkm.notes
		WHERE id = ${note_id}
		AND NOT EXISTS (SELECT FROM pkm.date_scans WHERE note_id = notes.id AND note_revision = notes.revision)
	`;
	return rows.length === 1;
}

describe("date_scans and date_mentions", () => {
	it("cache a note's dates for the agenda, for its current revision only", async () => {
		const note_id = await insert_note(sql, owner_id, "dentist on the 30th, taxes in April");
		expect(await is_waiting(note_id)).toBe(true);
		await record_scan(note_id, 1, ["2026-10-30", "2027-04-15"]);
		expect(await is_waiting(note_id)).toBe(false);
		expect(await agenda("2026-10-01", "2026-10-31")).toEqual([{ id: note_id, date: "2026-10-30" }]);

		await sql`UPDATE pkm.notes SET format = 'markdown' WHERE id = ${note_id}`;
		expect(await is_waiting(note_id)).toBe(true);
		expect(await agenda("2026-10-01", "2026-10-31")).toEqual([]);

		await record_scan(note_id, 2, ["2026-10-31"]);
		expect(await agenda("2026-10-01", "2026-10-31")).toEqual([{ id: note_id, date: "2026-10-31" }]);
		const scans = await sql`SELECT note_revision FROM pkm.date_scans WHERE note_id = ${note_id}`;
		expect(scans).toEqual([{ note_revision: 2 }]);
	});

	it("ignore a scan of an earlier revision which lands late", async () => {
		const note_id = await insert_note(sql, owner_id, "v1 mentions 2026-12-01");
		await sql`UPDATE pkm.notes SET body = 'v2 mentions 2026-12-02' WHERE id = ${note_id}`;
		await record_scan(note_id, 2, ["2026-12-02"]);
		await sql`INSERT INTO pkm.date_scans (note_id, note_revision) VALUES (${note_id}, 1)`;
		await sql`INSERT INTO pkm.date_mentions (note_id, note_revision, date) VALUES (${note_id}, 1, '2026-12-01')`;
		expect(await agenda("2026-12-01", "2026-12-02")).toEqual([{ id: note_id, date: "2026-12-02" }]);
	});

	it("reject a scan of a revision the note hasn't reached", async () => {
		const note_id = await insert_note(sql, owner_id, "only one revision");
		await expect(record_scan(note_id, 2, [])).rejects.toMatchObject({
			message: `note ${note_id} is only at revision 1`,
		});
	});

	it("reject a mention for a revision with no scan", async () => {
		const note_id = await insert_note(sql, owner_id, "v1 mentions 2026-12-05");
		await sql`UPDATE pkm.notes SET body = 'v2 mentions nothing' WHERE id = ${note_id}`;
		await record_scan(note_id, 2, []);
		await expect(sql`
			INSERT INTO pkm.date_mentions (note_id, note_revision, date) VALUES (${note_id}, 1, '2026-12-05')
		`).rejects.toMatchObject({
			constraint_name: "date_mentions_note_id_note_revision_fkey",
		});
	});

	it("are deleted along with the note", async () => {
		const note_id = await insert_note(sql, owner_id, "soon deleted 2026-12-03");
		await record_scan(note_id, 1, ["2026-12-03"]);
		await sql`DELETE FROM pkm.notes WHERE id = ${note_id}`;
		const [row] = await sql`SELECT count(*)::int FROM pkm.date_mentions WHERE note_id = ${note_id}`;
		expect(row!["count"]).toBe(0);
	});

	it("forbid update and truncate", async () => {
		const note_id = await insert_note(sql, owner_id, "on 2026-12-04");
		await record_scan(note_id, 1, ["2026-12-04"]);
		await expect(sql`UPDATE pkm.date_scans SET scan_time = now() WHERE note_id = ${note_id}`).rejects.toMatchObject({
			message: "cannot change row",
		});
		await expect(sql`UPDATE pkm.date_mentions SET date = date + 1 WHERE note_id = ${note_id}`).rejects.toMatchObject({
			message: "cannot change row",
		});
		await expect(sql`TRUNCATE pkm.date_mentions`).rejects.toMatchObject({
			message: "truncate is forbidden",
		});
		// TRUNCATE date_scans must cascade to date_mentions, so disarm that
		// table's trigger to see that date_scans has its own
		await expect(sql.begin(async (tx) => {
			await tx`DROP TRIGGER date_mentions_forbid_truncate ON pkm.date_mentions`;
			await tx`TRUNCATE pkm.date_scans CASCADE`;
		})).rejects.toMatchObject({
			message: "truncate is forbidden",
		});
	});
});
