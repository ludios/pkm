// An owner's notes in PostgreSQL: what the pages, the API, and the CLI read
// and write. Every function is scoped to one owner; another owner's note is
// treated as missing, and so is a deleted note, except where a thread shows
// where it was.

import { getLogger } from "@logtape/logtape";
import { A } from "ayy";
import { PostgresError } from "postgres";
import type postgres from "postgres";
import { nest, type ChildOrder } from "../nest.ts";
import { MAX_PAGE, type Cursor, type DeletedNote, type Format, type Note, type NotesPage, type NoteTime, type Related, type Revision, type ThreadPage } from "../note.ts";
import { find_refs } from "../refs.ts";
import { like_pattern, type SearchQuery } from "../search_query.ts";

/** A pool, a transaction, or a reserved connection: anything to run a query on */
export type Sql = postgres.ISql;

const log = getLogger(["pkm", "notes"]);

/** The most notes a thread page shows; a gist with thousands of comments makes a thread that long */
export const MAX_THREAD = 1000;

/** A note which doesn't exist, or isn't the owner's */
export class NoteNotFoundError extends Error {
	readonly note_id: number;

	constructor(note_id: number) {
		super(`no note ${note_id}`);
		this.name = "NoteNotFoundError";
		this.note_id = note_id;
	}
}

/** An edit based on a revision which is no longer the note's current one */
export class RevisionConflictError extends Error {
	/** The note as it is now */
	readonly current: Note;

	constructor(current: Note, expected_revision: number) {
		super(`note ${current.id} is at revision ${current.revision}, not ${expected_revision}`);
		this.name = "RevisionConflictError";
		this.current = current;
	}
}

/** A move which would put a note among its own replies */
export class ThreadCycleError extends Error {
	constructor(note_id: number, parent_id: number) {
		super(`note ${note_id} can't reply to ${parent_id}, which is among its replies`);
		this.name = "ThreadCycleError";
	}
}

/** A note with nothing in it */
export class EmptyNoteError extends Error {
	constructor() {
		super("a note needs some text");
		this.name = "EmptyNoteError";
	}
}

/** The columns of a Note, from pkm.notes AS n */
function note_columns(sql: Sql) {
	return sql`
		n.id,
		to_json(n.birth_time) #>> '{}' AS birth_time,
		n.parent_id,
		n.revision,
		n.format,
		n.body,
		n.agent,
		(SELECT count(*) FROM pkm.notes AS r WHERE r.parent_id = n.id AND r.delete_time IS NULL)::int AS reply_count,
		COALESCE(
			(SELECT 'https://x.com/i/status/' || t.id FROM pkm.tweets AS t WHERE t.note_id = n.id),
			(SELECT g.html_url FROM pkm.gists AS g WHERE g.note_id = n.id),
			-- As GitHub links to a comment, which shows it even among a gist's comments which the page folds away
			(SELECT format('%s?permalink_comment_id=%s#gistcomment-%s', g.html_url, c.id, c.id)
			 FROM pkm.gist_comments AS c JOIN pkm.gists AS g ON g.owner_id = c.owner_id AND g.id = c.gist_id
			 WHERE c.note_id = n.id)
		) AS source_url
	`;
}

function to_notes(rows: postgres.RowList<postgres.Row[]>): Note[] {
	return rows.map((row) => row as unknown as Note);
}

/**
 * @param ids notes' ids, which may repeat
 * @returns those of them which are the owner's and aren't deleted
 */
export async function get_notes(sql: Sql, owner_id: number, ids: Iterable<number>): Promise<Note[]> {
	const unique = [...new Set(ids)];
	if (unique.length === 0) {
		return [];
	}
	return to_notes(await sql`
		SELECT ${note_columns(sql)}
		FROM pkm.notes AS n
		WHERE n.owner_id = ${owner_id} AND n.id = ANY (${unique}::int[]) AND n.delete_time IS NULL
	`);
}

/** @throws NoteNotFoundError */
export async function get_note(sql: Sql, owner_id: number, id: number): Promise<Note> {
	const [note] = await get_notes(sql, owner_id, [id]);
	if (note === undefined) {
		throw new NoteNotFoundError(id);
	}
	return note;
}

/**
 * A note's revisions, even a deleted note's, each with the time it was made;
 * a move saves the note again without making one. A revision which was
 * replaced in the transaction which made it wasn't kept, so the numbers may
 * skip.
 *
 * @returns the note's revisions, oldest first
 * @throws NoteNotFoundError
 */
export async function list_revisions(sql: Sql, owner_id: number, id: number): Promise<Revision[]> {
	const revisions = await sql`
		SELECT DISTINCT ON (n.revision)
			n.revision,
			to_json(n.row_start) #>> '{}' AS saved_time,
			n.format,
			n.body,
			n.agent
		FROM pkm.notes_with_history AS n
		WHERE n.id = ${id} AND n.owner_id = ${owner_id}
		ORDER BY n.revision, n.row_start
	`;
	if (revisions.length === 0) {
		throw new NoteNotFoundError(id);
	}
	return revisions.map((row) => row as unknown as Revision);
}

/**
 * Find what a page's notes refer to without listing: the notes they reply
 * to, and the notes they transclude, and the ones those transclude.
 *
 * @param notes   the page's notes
 * @param origins origins whose /n/<id> URLs are notes
 * @param also    the ids of other notes to send, but not what they refer to, as the parent a note left
 */
export async function find_related(sql: Sql, owner_id: number, notes: readonly Note[], origins: readonly string[], also: readonly number[] = []): Promise<Related> {
	const related: Related = { notes: {}, tweet_notes: {} };
	const listed = new Set(notes.map((n) => n.id));
	const parent_ids = notes.map((n) => n.parent_id).filter((id): id is number => id !== null && !listed.has(id));

	let level: readonly Note[] = notes;
	let wanted: number[] = parent_ids;
	// The page's notes transclude notes, which transclude notes; the page
	// shows those as links.
	for (let depth = 0; depth < 2; depth++) {
		const note_ids: number[] = [];
		const tweet_ids: string[] = [];
		for (const note of level) {
			for (const ref of find_refs(note.body, origins)) {
				if (ref.kind === "note") {
					note_ids.push(ref.id);
				} else if (!(ref.id in related.tweet_notes)) {
					tweet_ids.push(ref.id);
				}
			}
		}
		if (tweet_ids.length > 0) {
			// A tweet whose note is deleted stays a link to the tweet
			const rows = await sql`
				SELECT t.id::text, t.note_id
				FROM pkm.tweets AS t JOIN pkm.notes AS n ON n.id = t.note_id
				WHERE t.owner_id = ${owner_id} AND t.id = ANY (${tweet_ids}::bigint[]) AND n.delete_time IS NULL
			`;
			for (const row of rows) {
				related.tweet_notes[row["id"] as string] = row["note_id"] as number;
				note_ids.push(row["note_id"] as number);
			}
		}
		wanted = [...wanted, ...note_ids].filter((id) => !listed.has(id) && !(id in related.notes));
		level = await get_notes(sql, owner_id, wanted);
		for (const note of level) {
			related.notes[note.id] = note;
		}
		wanted = [];
	}
	for (const note of await get_notes(sql, owner_id, also.filter((id) => !listed.has(id) && !(id in related.notes)))) {
		related.notes[note.id] = note;
	}
	return related;
}

/**
 * @param limit how many notes were asked for; a page with fewer is the last
 * @returns where the page after `notes` starts, or null if there is none
 */
function next_cursor(notes: readonly Note[], limit: number): Cursor | null {
	const last = notes.at(-1);
	if (notes.length < limit || last === undefined) {
		return null;
	}
	return { birth_time: last.birth_time, id: last.id };
}

/**
 * The owner's notes, newest first, or those which match a search.
 *
 * @param query   what a search asks for, or null for every note
 * @param before  where the previous page ended, or null for the newest notes
 * @param limit   how many notes, at most MAX_PAGE
 * @param origins origins whose /n/<id> URLs are notes
 */
export async function list_notes(
	sql: Sql,
	owner_id: number,
	{ query, before, limit, origins }: { query: SearchQuery | null; before: Cursor | null; limit: number; origins: readonly string[] },
): Promise<NotesPage> {
	A.gte(limit, 1);
	A.lte(limit, MAX_PAGE);
	const conditions = [sql`n.owner_id = ${owner_id}`, sql`n.delete_time IS NULL`];
	if (before !== null) {
		conditions.push(sql`(n.birth_time, n.id) < (${before.birth_time}::timestamptz, ${before.id})`);
	}
	for (const term of query?.include ?? []) {
		conditions.push(sql`n.body ILIKE ${like_pattern(term)}`);
	}
	for (const term of query?.exclude ?? []) {
		conditions.push(sql`n.body NOT ILIKE ${like_pattern(term)}`);
	}
	if (query !== null && query.from !== null) {
		conditions.push(sql`n.birth_time >= ${query.from}::timestamptz`);
	}
	if (query !== null && query.until !== null) {
		conditions.push(sql`n.birth_time < ${query.until}::timestamptz`);
	}
	const where = conditions.reduce((acc, condition) => sql`${acc} AND ${condition}`);

	const started = performance.now();
	const notes = to_notes(await sql`
		SELECT ${note_columns(sql)}
		FROM pkm.notes AS n
		WHERE ${where}
		ORDER BY n.birth_time DESC, n.id DESC
		LIMIT ${limit}
	`);
	if (query !== null) {
		log.info("search for {query} found {count} notes in {ms} ms", {
			query, count: notes.length, ms: Math.round(performance.now() - started),
		});
	}
	return {
		notes,
		related: await find_related(sql, owner_id, notes, origins),
		next:    next_cursor(notes, limit),
	};
}

/** A note of a thread which the thread shows, enough to put it in its place */
export interface ThreadMember extends NoteTime {
	parent_id: number | null;
	/** Whether it's deleted, and shown only where it was, as a note below it isn't */
	deleted:   boolean;
}

/** @returns how many of the members aren't deleted */
function count_live(members: readonly ThreadMember[]): number {
	return members.filter((m) => !m.deleted).length;
}

/**
 * @param note_ids notes' ids
 * @returns for each of them which is the owner's, every note of its thread
 *          which the thread shows, oldest first: those which aren't deleted,
 *          and the deleted notes above them
 */
export async function thread_members(sql: Sql, owner_id: number, note_ids: readonly number[]): Promise<Map<number, ThreadMember[]>> {
	const rows = await sql`
		WITH RECURSIVE up AS (
			SELECT id AS start, id, parent_id FROM pkm.notes WHERE id = ANY (${note_ids}::int[]) AND owner_id = ${owner_id}
			UNION ALL
			SELECT up.start, n.id, n.parent_id FROM pkm.notes AS n JOIN up ON n.id = up.parent_id
		), down AS (
			-- Each thread's root, then every note below it, deleted or not
			SELECT start, id FROM up WHERE parent_id IS NULL
			UNION ALL
			SELECT down.start, n.id FROM pkm.notes AS n JOIN down ON n.parent_id = down.id
		), shown AS (
			SELECT down.start, n.id, n.parent_id FROM down JOIN pkm.notes AS n ON n.id = down.id WHERE n.delete_time IS NULL
			UNION
			SELECT shown.start, n.id, n.parent_id FROM pkm.notes AS n JOIN shown ON n.id = shown.parent_id
		)
		SELECT shown.start, n.id, to_json(n.birth_time) #>> '{}' AS birth_time, n.parent_id, n.delete_time IS NOT NULL AS deleted
		FROM shown JOIN pkm.notes AS n ON n.id = shown.id
		ORDER BY shown.start, n.birth_time, n.id
	`;
	const threads = new Map<number, ThreadMember[]>();
	for (const row of rows) {
		const start = row["start"] as number;
		const members = threads.get(start) ?? [];
		members.push({
			id:         row["id"] as number,
			birth_time: row["birth_time"] as string,
			parent_id:  row["parent_id"] as number | null,
			deleted:    row["deleted"] as boolean,
		});
		threads.set(start, members);
	}
	return threads;
}

/** @returns the orders which an outline gave to replies to these notes, each of which must be the owner's */
export async function child_orders(sql: Sql, note_ids: readonly number[]): Promise<ChildOrder[]> {
	return await sql<ChildOrder[]>`
		SELECT parent_id, child_ids, skipped_levels FROM pkm.child_orders WHERE parent_id = ANY (${note_ids}::int[])
	`;
}

/**
 * @param note_id any note of a thread
 * @returns the id of the note which a note added to the thread replies to:
 *          the root, or if that's deleted, the note nearest to it which isn't
 * @throws NoteNotFoundError, also for a thread whose notes are all deleted
 */
export async function thread_reply_to(sql: Sql, owner_id: number, note_id: number): Promise<number> {
	const members = (await thread_members(sql, owner_id, [note_id])).get(note_id) ?? [];
	const [nearest] = nest(members).filter((r) => !r.note.deleted).toSorted((a, b) => a.depth - b.depth);
	if (nearest === undefined) {
		throw new NoteNotFoundError(note_id);
	}
	return nearest.note.id;
}

/**
 * The thread which a note is in, oldest first: all of it, or for a thread
 * of more than `max` notes, the `max` around the note. A deleted note is in
 * its place while a note below it isn't deleted.
 *
 * @param max how many notes at most; Infinity for all of them
 * @throws NoteNotFoundError, also for a deleted note which isn't in its place
 */
export async function get_thread(sql: Sql, owner_id: number, note_id: number, origins: readonly string[], max = MAX_THREAD): Promise<ThreadPage> {
	A.gte(max, 1);
	const members = (await thread_members(sql, owner_id, [note_id])).get(note_id) ?? [];
	const at = members.findIndex((m) => m.id === note_id);
	if (at === -1) {
		// Missing, another owner's, or deleted with no note below it which isn't
		throw new NoteNotFoundError(note_id);
	}
	const first = members[0]!;
	const end = members.findLast((m) => !m.deleted);
	A(end !== undefined, `thread of note ${note_id} shows only deleted notes`);
	const root = members.find((m) => m.parent_id === null);
	A(root !== undefined, `thread of note ${note_id} has no root`);
	const half = Math.floor(max / 2);
	const from = Math.max(0, Math.min(at - half, members.length - max));
	const shown = members.slice(from, from + max);
	const after = from + shown.length;
	const deleted = shown.filter((m) => m.deleted).map((m): DeletedNote => ({ id: m.id, birth_time: m.birth_time, parent_id: m.parent_id, deleted: true }));
	const by_id = new Map((await get_notes(sql, owner_id, shown.flatMap((m) => m.deleted ? [] : [m.id]))).map((n) => [n.id, n]));
	const notes = shown.flatMap((m) => by_id.get(m.id) ?? []);
	return {
		notes,
		// With what the deleted notes reply to, which may be before the first listed
		related: await find_related(sql, owner_id, notes, origins, deleted.flatMap((d) => d.parent_id === null ? [] : [d.parent_id])),
		next:    null,
		deleted,
		orders:  await child_orders(sql, shown.map((m) => m.id)),
		first:   { id: first.id, birth_time: first.birth_time },
		end:     { id: end.id, birth_time: end.birth_time },
		root_id: root.id,
		before:  count_live(members.slice(0, from)),
		after:   count_live(members.slice(after)),
		// Notes whose windows end where this one starts, and start where it ends
		previous_id: from === 0 ? null : members[Math.max(0, from - max + half)]!.id,
		next_id:     after === members.length ? null : members[Math.min(members.length - 1, after + half)]!.id,
	};
}

/**
 * @returns for a deleted note which its thread no longer shows, the nearest
 *          note above it which the thread shows; null if there's none, or if
 *          the note is missing or another owner's
 */
export async function shown_above(sql: Sql, owner_id: number, id: number): Promise<number | null> {
	const ancestors = await sql`
		WITH RECURSIVE up AS (
			SELECT 0 AS height, parent_id FROM pkm.notes WHERE id = ${id} AND owner_id = ${owner_id}
			UNION ALL
			SELECT up.height + 1, n.parent_id FROM pkm.notes AS n JOIN up ON n.id = up.parent_id
		)
		SELECT parent_id FROM up WHERE parent_id IS NOT NULL ORDER BY height
	`;
	const shown = new Set((await thread_members(sql, owner_id, [id])).get(id)?.map((m) => m.id));
	return ancestors.map((row) => row["parent_id"] as number).find((ancestor) => shown.has(ancestor)) ?? null;
}

/**
 * @param error     what PostgreSQL threw
 * @param note_id   the note being moved, or null for a note being inserted
 * @param parent_id the note it was to reply to
 * @returns `error` as a domain error, if PostgreSQL said that the parent is
 *          missing or would make a cycle; otherwise `error`
 */
function thread_error(error: unknown, note_id: number | null, parent_id: number | null): unknown {
	if (!(error instanceof PostgresError) || parent_id === null) {
		return error;
	}
	if (error.constraint_name === "notes_owner_id_parent_id_fkey") {
		return new NoteNotFoundError(parent_id);
	}
	if (note_id !== null && error.message.endsWith(" cannot be among its own replies")) {
		return new ThreadCycleError(note_id, parent_id);
	}
	return error;
}

/**
 * @param parent_id the note which a note is to reply to, or null
 * @throws NoteNotFoundError if it's missing, another owner's, or deleted
 */
async function check_parent(sql: Sql, owner_id: number, parent_id: number | null): Promise<void> {
	if (parent_id === null) {
		return;
	}
	const [row] = await sql`
		SELECT FROM pkm.notes WHERE id = ${parent_id} AND owner_id = ${owner_id} AND delete_time IS NULL
	`;
	if (row === undefined) {
		throw new NoteNotFoundError(parent_id);
	}
}

/**
 * @param body      the note's text; it may not be only whitespace
 * @param parent_id the note it replies to, or null
 * @param agent     the agent writing it, or null for the owner
 * @throws EmptyNoteError, NoteNotFoundError for a missing or deleted parent
 */
export async function create_note(
	sql: Sql,
	owner_id: number,
	{ body, format, parent_id, agent }: { body: string; format: Format; parent_id: number | null; agent: string | null },
): Promise<Note> {
	if (body.trim() === "") {
		throw new EmptyNoteError();
	}
	await check_parent(sql, owner_id, parent_id);
	let id: number;
	try {
		const [row] = await sql`
			INSERT INTO pkm.notes (owner_id, parent_id, format, body, agent)
			VALUES (${owner_id}, ${parent_id}, ${format}, ${body}, ${agent})
			RETURNING id
		`;
		id = row!["id"] as number;
	} catch (error) {
		throw thread_error(error, null, parent_id);
	}
	log.info("created note {id}, replying to {parent_id}, by {agent}", { id, parent_id, agent: agent ?? "the owner" });
	return await get_note(sql, owner_id, id);
}

/**
 * Replace a note's body, if it's still at the revision which the editor saw.
 *
 * @param expected_revision the revision which the edit started from
 * @param agent             the agent writing it, or null for the owner
 * @throws EmptyNoteError, NoteNotFoundError, RevisionConflictError
 */
export async function edit_note(
	sql: Sql,
	owner_id: number,
	id: number,
	{ body, expected_revision, agent }: { body: string; expected_revision: number; agent: string | null },
): Promise<Note> {
	if (body.trim() === "") {
		throw new EmptyNoteError();
	}
	const rows = await sql`
		UPDATE pkm.notes
		SET body = ${body}, agent = CASE WHEN body = ${body} THEN agent ELSE ${agent} END
		WHERE id = ${id} AND owner_id = ${owner_id} AND revision = ${expected_revision} AND delete_time IS NULL
		RETURNING revision
	`;
	if (rows.length === 0) {
		const current = await get_note(sql, owner_id, id);
		throw new RevisionConflictError(current, expected_revision);
	}
	log.info("edited note {id}, now at revision {revision}, by {agent}", { id, revision: rows[0]!["revision"], agent: agent ?? "the owner" });
	return await get_note(sql, owner_id, id);
}

/**
 * Move a note, with its replies, to reply to another note, or to no note.
 *
 * @param parent_id the note it will reply to, or null
 * @returns the note, and the note it replied to before, or null
 * @throws NoteNotFoundError, also for a deleted note or parent; ThreadCycleError
 */
export async function move_note(sql: postgres.Sql, owner_id: number, id: number, parent_id: number | null): Promise<{ note: Note; previous_parent_id: number | null }> {
	return await sql.begin(async (tx) => {
		const [row] = await tx`
			SELECT parent_id FROM pkm.notes WHERE id = ${id} AND owner_id = ${owner_id} AND delete_time IS NULL FOR UPDATE
		`;
		if (row === undefined) {
			throw new NoteNotFoundError(id);
		}
		await check_parent(tx, owner_id, parent_id);
		try {
			await tx`UPDATE pkm.notes SET parent_id = ${parent_id} WHERE id = ${id}`;
		} catch (error) {
			throw thread_error(error, id, parent_id);
		}
		log.info("moved note {id} to reply to {parent_id}", { id, parent_id });
		return { note: await get_note(tx, owner_id, id), previous_parent_id: row["parent_id"] as number | null };
	});
}

/**
 * Delete a note. It stays in its place, so that its replies still reply to
 * it, and its thread stays in one piece.
 *
 * @returns the note it replied to, or null
 * @throws NoteNotFoundError, also for a note already deleted
 */
export async function delete_note(sql: Sql, owner_id: number, id: number): Promise<{ parent_id: number | null }> {
	const [row] = await sql`
		UPDATE pkm.notes SET delete_time = now()
		WHERE id = ${id} AND owner_id = ${owner_id} AND delete_time IS NULL
		RETURNING parent_id
	`;
	if (row === undefined) {
		throw new NoteNotFoundError(id);
	}
	log.info("deleted note {id}", { id });
	return { parent_id: row["parent_id"] as number | null };
}

/**
 * @returns the owner's notes which refer to the note by URL, newest first
 */
export async function quoted_by(sql: Sql, owner_id: number, id: number, origins: readonly string[]): Promise<Note[]> {
	const tweet_ids = (await sql`
		SELECT id::text FROM pkm.tweets WHERE owner_id = ${owner_id} AND note_id = ${id}
	`).map((row) => row["id"] as string);
	// Each pattern ends where the id does, so that /n/1 doesn't find /n/10
	const patterns = [`/n/${id}([^0-9]|$)`, ...tweet_ids.map((tweet_id) => `/status(es)?/${tweet_id}([^0-9]|$)`)];
	const candidates = to_notes(await sql`
		SELECT ${note_columns(sql)}
		FROM pkm.notes AS n
		WHERE n.owner_id = ${owner_id} AND n.id != ${id} AND n.delete_time IS NULL AND n.body ~ ANY (${patterns}::text[])
		ORDER BY n.birth_time DESC, n.id DESC
		LIMIT ${MAX_PAGE}
	`);
	// The patterns also match URLs at other origins
	return candidates.filter((note) => find_refs(note.body, origins).some((ref) =>
		ref.kind === "note" ? ref.id === id : tweet_ids.includes(ref.id),
	));
}
