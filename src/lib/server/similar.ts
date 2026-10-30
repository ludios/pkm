// Model-output: Claude Opus 5.5

// Notes like one being written, so that it can join an old thread rather
// than start a new one. Found without an index: a note matching more of the
// draft's distinctive words is more alike.

import type { Note } from "../note.ts";
import { like_pattern } from "../search_query.ts";
import { get_notes, type Sql } from "./notes.ts";

// Words too common to tell notes apart, and the parts of URLs
const COMMON = new Set(`
	about after again also because been before being could does doing don't from have here into it's just
	know like make more most much need only other really should some than that their them then there these
	they thing things think this those through very want were what when where which while will with would
	your http https www com org html
`.split(/\s+/));

/**
 * @param text a draft
 * @param max  how many words, at most
 * @returns the draft's longest words of four or more letters, lowercased,
 *          leaving out common ones; longer words are rarer, so tell more
 */
export function distinctive_words(text: string, max = 6): string[] {
	const words = new Set(text.toLowerCase().match(/[\p{L}\p{N}_'-]{4,}/gu) ?? []);
	return [...words]
		.filter((w) => !COMMON.has(w) && !/^\d+$/.test(w))
		.toSorted((a, b) => b.length - a.length)
		.slice(0, max);
}

/** A note like a draft, and where its thread continues */
export interface Similar {
	note:       Note;
	/** The newest note in its thread, which a note added to the thread replies to */
	thread_end: number;
}

/**
 * @param text the draft
 * @returns up to `limit` of the owner's notes with the most of the draft's
 *          distinctive words, at least two of them, newest first among equals
 */
export async function similar_notes(sql: Sql, owner_id: number, text: string, limit = 3): Promise<Similar[]> {
	const words = distinctive_words(text);
	if (words.length < 2) {
		return [];
	}
	const patterns = words.map(like_pattern);
	const score = patterns.map((p) => sql`(n.body ILIKE ${p})::int`).reduce((a, b) => sql`${a} + ${b}`);
	const rows = await sql`
		SELECT id FROM (
			SELECT n.id, n.birth_time, ${score} AS score
			FROM pkm.notes AS n
			WHERE n.owner_id = ${owner_id} AND n.body ILIKE ANY (${patterns}::text[])
		) AS scored
		WHERE score >= 2
		ORDER BY score DESC, birth_time DESC
		LIMIT ${limit}
	`;
	const ids = rows.map((row) => row["id"] as number);
	if (ids.length === 0) {
		return [];
	}
	const ends = await sql`
		WITH RECURSIVE up AS (
			SELECT id AS start, id, parent_id FROM pkm.notes WHERE id = ANY (${ids}::int[])
			UNION ALL
			SELECT up.start, n.id, n.parent_id FROM pkm.notes AS n JOIN up ON n.id = up.parent_id
		), down AS (
			SELECT start, id FROM up WHERE parent_id IS NULL
			UNION ALL
			SELECT down.start, n.id FROM pkm.notes AS n JOIN down ON n.parent_id = down.id
		)
		SELECT DISTINCT ON (down.start) down.start, n.id
		FROM down JOIN pkm.notes AS n ON n.id = down.id
		ORDER BY down.start, n.birth_time DESC, n.id DESC
	`;
	const end_of = new Map(ends.map((row) => [row["start"] as number, row["id"] as number]));
	const notes = new Map((await get_notes(sql, owner_id, ids)).map((n) => [n.id, n]));
	return ids.flatMap((id) => {
		const note = notes.get(id);
		return note === undefined ? [] : [{ note, thread_end: end_of.get(id) ?? id }];
	});
}
