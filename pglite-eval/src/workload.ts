// Model-output: Claude Opus 5.5

// A day of notes work, run the same way in Node and in a browser so that their
// timings compare: write notes, edit some, and read them back.

import type { PGliteInterface } from "@electric-sql/pglite";
import { A } from "ayy";

/** A measurement: what was done, and how long it took */
export type Timing = { step: string; ms: number };

const words = (
	"the of and to in is it that for on with as was at by this be from or have an they which one you had not but what " +
	"all were when we there can more if out so said about other into could time has two some only first may then would " +
	"note meeting agenda call project idea book read write tomorrow today week monday friday plan draft review email " +
	"remember buy fix check send ask doctor dentist garden kitchen server deploy backup postgres schema query index"
).split(" ");

/**
 * @param count how many bodies to make
 * @returns `count` note bodies of about 1 KB of English-ish words, the same
 *          ones on every call, so that runs store and search the same text
 */
export function synthetic_bodies(count: number): string[] {
	A.gte(count, 0);
	let state = 1;
	const random_word = (): string => {
		// A linear congruential generator is plenty for picking words, if we
		// use its high bits; its low bits repeat every few steps
		state = (Math.imul(state, 1103515245) + 12345) >>> 0;
		return words[(state >>> 16) % words.length]!;
	};
	return Array.from({ length: count }, () => {
		const body: string[] = [];
		for (let length = 0; length < 1000; ) {
			const word = random_word();
			body.push(word);
			length += word.length + 1;
		}
		return body.join(" ");
	});
}

/**
 * @param fn something to time
 * @returns what `fn` returned, and how many milliseconds it took
 */
export async function timed<T>(fn: () => Promise<T>): Promise<[T, number]> {
	const start = performance.now();
	const result = await fn();
	return [result, performance.now() - start];
}

/**
 * @param runs how many times to run `fn`
 * @param fn   something to time
 * @returns the median of `fn`'s run times in milliseconds
 */
async function median_ms(runs: number, fn: () => Promise<unknown>): Promise<number> {
	const times: number[] = [];
	for (let run = 0; run < runs; run++) {
		times.push((await timed(fn))[1]);
	}
	times.sort((a, b) => a - b);
	return times[Math.floor(runs / 2)]!;
}

/**
 * @param db a database where `run_workload` has run
 * @returns the newest 50 of the notes which `run_workload` wrote, newest first
 */
export async function newest_notes(db: PGliteInterface): Promise<unknown[]> {
	const { rows } = await db.query(`
		SELECT id, birth_time, left(body, 200)
		FROM pkm.notes
		WHERE owner_id = (SELECT id FROM pkm.users WHERE username = 'bench')
		ORDER BY birth_time DESC, id DESC
		LIMIT 50
	`);
	return rows;
}

/**
 * Check that a database kept everything which `run_workload` wrote.
 *
 * @param db         a database where `run_workload` has run
 * @param note_count the note count which `run_workload` was given
 * @throws if any note or earlier version of an edited note is missing
 */
export async function check_workload(db: PGliteInterface, note_count: number): Promise<void> {
	const { rows: [kept] } = await db.query<{ notes: number; versions: number }>(`
		SELECT
			(SELECT count(*)::int FROM pkm.notes WHERE owner_id = users.id) AS notes,
			(SELECT count(*)::int FROM pkm.notes_history WHERE owner_id = users.id) AS versions
		FROM pkm.users
		WHERE username = 'bench'
	`);
	const versions = Math.floor(note_count / 10);
	if (kept?.notes !== note_count || kept.versions !== versions) {
		throw new Error(`the database kept ${kept?.notes ?? 0} of ${note_count} notes and ${kept?.versions ?? 0} of ${versions} earlier versions`);
	}
}

/**
 * Write `note_count` notes for a new user, edit a tenth of them one at a
 * time, and read them back.
 *
 * @param db         a database with the pkm schema and no user named "bench"
 * @param note_count how many notes to write
 * @returns how long each step took
 */
export async function run_workload(db: PGliteInterface, note_count: number): Promise<Timing[]> {
	A.gte(note_count, 10);
	const timings: Timing[] = [];
	const { rows: [user] } = await db.query<{ id: number }>(`
		INSERT INTO pkm.users (username, hashed_password)
		VALUES ('bench', 'not-a-real-hash')
		RETURNING id::int
	`);
	A(user);

	const bodies = synthetic_bodies(note_count);
	const [{ rows: notes }, insert_ms] = await timed(() => db.query<{ id: number }>(`
		INSERT INTO pkm.notes (owner_id, format, body)
		SELECT $1, 'text', unnest($2::text[])
		RETURNING id
	`, [user.id, bodies]));
	A.eq(notes.length, note_count);
	timings.push({ step: `insert ${note_count} notes in one statement`, ms: insert_ms });

	const edited = notes.slice(0, Math.floor(note_count / 10));
	const [, edit_ms] = await timed(async () => {
		for (const { id } of edited) {
			await db.query(`UPDATE pkm.notes SET body = body || ' edited' WHERE id = $1`, [id]);
		}
	});
	timings.push({ step: "edit a note, each in its own transaction (mean)", ms: edit_ms / edited.length });

	const { rows: [history] } = await db.query<{ count: number }>(`
		SELECT count(*)::int FROM pkm.notes_history WHERE owner_id = $1
	`, [user.id]);
	A.eq(history?.count, edited.length);

	timings.push({ step: "timeline: newest 50 notes (median)", ms: await median_ms(5, () => newest_notes(db)) });
	timings.push({
		step: `search all ${note_count} notes with ILIKE (median)`,
		ms: await median_ms(5, () => db.query(`SELECT count(*) FROM pkm.notes WHERE body ILIKE '%dentist tomorrow%'`)),
	});
	return timings;
}
