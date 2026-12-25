// Notes like one being written, so that it can join an old thread rather
// than start a new one. A note matching more of the draft's distinctive
// words is more alike.

import type { Note } from "../note.ts";
import { like_pattern } from "../search_query.ts";
import { get_notes, thread_members, thread_reply_to, type Sql } from "./notes.ts";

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
 *          leaving out common ones and URLs; longer words are rarer, so tell
 *          more. A URL's host, such as this site's in a quoted note's URL,
 *          says nothing about what the draft is about.
 */
export function distinctive_words(text: string, max = 6): string[] {
	const prose = text.toLowerCase().replace(/[a-z][a-z0-9+.-]*:\/\/\S+/g, " ");
	const words = new Set(prose.match(/[\p{L}\p{N}][\p{L}\p{N}_'-]{3,}/gu) ?? []);
	return [...words]
		.filter((w) => !COMMON.has(w) && !/^\d+$/.test(w))
		.toSorted((a, b) => b.length - a.length)
		.slice(0, max);
}

/** A note like a draft, and how to add to its thread */
export interface Similar {
	note:     Note;
	/** The note which a note added to its thread replies to */
	reply_to: number;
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
			WHERE n.owner_id = ${owner_id} AND n.delete_time IS NULL AND n.body ILIKE ANY (${patterns}::text[])
		) AS scored
		WHERE score >= 2
		ORDER BY score DESC, birth_time DESC
		LIMIT ${limit}
	`;
	const ids = rows.map((row) => row["id"] as number);
	if (ids.length === 0) {
		return [];
	}
	const threads = await thread_members(sql, owner_id, ids);
	const notes = new Map((await get_notes(sql, owner_id, ids)).map((n) => [n.id, n]));
	return ids.flatMap((id) => {
		const note = notes.get(id);
		const members = threads.get(id);
		// Either may lack a note deleted since the search
		return note === undefined || members === undefined ? [] : [{ note, reply_to: thread_reply_to(members) }];
	});
}
