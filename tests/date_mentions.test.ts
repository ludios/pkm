// Model-output: Claude Opus 5.5

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fc from "fast-check";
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
 * @param body any text
 * @returns what pkm.extract_dates finds in body, as sorted YYYY-MM-DD strings
 */
async function extract_dates(body: string): Promise<string[]> {
	const rows = await sql`SELECT d::text FROM pkm.extract_dates(${body}) AS d ORDER BY d`;
	return rows.map((row) => row["d"]);
}

/**
 * @param note_id a pkm.notes id
 * @returns the dates date_mentions has for the note, as sorted YYYY-MM-DD strings
 */
async function mentioned_dates(note_id: number): Promise<string[]> {
	const rows = await sql`SELECT date::text FROM pkm.date_mentions WHERE note_id = ${note_id} ORDER BY date`;
	return rows.map((row) => row["date"]);
}

/**
 * @returns whether year-month-day exists in the proleptic Gregorian calendar
 *          which PostgreSQL uses; year 0 does not exist
 */
function is_real_date(year: number, month: number, day: number): boolean {
	const is_leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
	const days_in_month = [31, is_leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
	return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= days_in_month[month - 1]!;
}

describe("extract_dates", () => {
	it.each([
		["Dentist 2026-10-30.",                          ["2026-10-30"]],
		["2026-10-30, and again 2026-10-30",             ["2026-10-30"]],
		["call at 2026-11-02T15:00:00Z",                 ["2026-11-02"]],
		['<time datetime="2026-12-01">Tuesday</time>',   ["2026-12-01"]],
		["2028-02-29 is a leap day; 2026-02-29 is not",  ["2028-02-29"]],
		["2026-04-31 2026-13-01 2026-00-10 0000-01-01",  []],
		["12026-10-30 2026-10-301 2026-1-5 20261030",    []],
		["0001-01-01 and 9999-12-31",                    ["0001-01-01", "9999-12-31"]],
	])("finds the dates in %j", async (body, expected) => {
		expect(await extract_dates(body)).toEqual(expected);
	});

	it("finds YYYY-MM-DD exactly when it is a real date, and never raises", async () => {
		const pad = (n: number, width: number) => String(n).padStart(width, "0");
		const digitless = fc.string({ unit: fc.constantFrom("a", " ", "-", ":", "T", "/", "<", '"', "é", "\n") });
		await fc.assert(
			fc.asyncProperty(
				digitless,
				fc.integer({ min: 0, max: 9999 }),
				fc.integer({ min: 0, max: 13 }),
				fc.integer({ min: 0, max: 32 }),
				digitless,
				async (before, year, month, day, after) => {
					const date = `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
					const expected = is_real_date(year, month, day) ? [date] : [];
					expect(await extract_dates(before + date + after)).toEqual(expected);
				},
			),
			{ numRuns: 500 },
		);
	});
});

describe("date_mentions", () => {
	it("follows the note's body through insert, edit, and delete", async () => {
		const [note] = await sql`
			INSERT INTO pkm.notes (owner_id, format, body)
			VALUES (${owner_id}, 'text', 'dentist 2026-10-30, taxes 2027-04-15')
			RETURNING id
		`;
		const note_id: number = note!["id"];
		expect(await mentioned_dates(note_id)).toEqual(["2026-10-30", "2027-04-15"]);

		await sql`UPDATE pkm.notes SET body = 'dentist moved to 2026-11-06, taxes 2027-04-15' WHERE id = ${note_id}`;
		expect(await mentioned_dates(note_id)).toEqual(["2026-11-06", "2027-04-15"]);

		await sql`UPDATE pkm.notes SET format = 'markdown' WHERE id = ${note_id}`;
		expect(await mentioned_dates(note_id)).toEqual(["2026-11-06", "2027-04-15"]);

		await sql`UPDATE pkm.notes SET body = 'nothing scheduled' WHERE id = ${note_id}`;
		expect(await mentioned_dates(note_id)).toEqual([]);

		await sql`UPDATE pkm.notes SET body = 'back on 2026-12-24' WHERE id = ${note_id}`;
		await sql`DELETE FROM pkm.notes WHERE id = ${note_id}`;
		expect(await mentioned_dates(note_id)).toEqual([]);
	});

	it("forbids update and truncate", async () => {
		await sql`INSERT INTO pkm.notes (owner_id, format, body) VALUES (${owner_id}, 'text', 'on 2026-10-30')`;
		await expect(sql`UPDATE pkm.date_mentions SET date = date + 1`).rejects.toMatchObject({
			message: "cannot change row",
		});
		await expect(sql`TRUNCATE pkm.date_mentions`).rejects.toMatchObject({
			message: "truncate is forbidden",
		});
	});
});
