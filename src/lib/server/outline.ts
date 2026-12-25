// Loads a thread as an outline, and makes the changes which an outline's
// commands ask for; see docs/outline.md.

import { getLogger } from "@logtape/logtape";
import { A } from "ayy";
import { PostgresError } from "postgres";
import type postgres from "postgres";
import { MAX_OUTLINE, child_places, entries_of, same_places, type Entry, type OutlineAnswer, type OutlineChange, type OutlinePage } from "../outline.ts";
import { EmptyNoteError, NoteNotFoundError, child_orders, find_related, get_notes, thread_members, type Sql } from "./notes.ts";

const log = getLogger(["pkm", "outline"]);

/** A thread with too many notes to show as an outline */
export class OutlineTooLongError extends Error {
	/** How many notes the thread shows */
	readonly count: number;

	constructor(count: number) {
		super(`This thread has ${count} notes, and an outline can't have more than ${MAX_OUTLINE}`);
		this.name = "OutlineTooLongError";
		this.count = count;
	}
}

/** A change to an outline which isn't as the change expects it to be */
export class OutlineConflictError extends Error {
	constructor() {
		super("The outline was changed elsewhere");
		this.name = "OutlineConflictError";
	}
}

/** @returns the thread which the note is in, as an outline's entries; none if the note is missing, or deleted and no longer shown */
async function load_entries(sql: Sql, owner_id: number, note_id: number): Promise<Entry[]> {
	const members = (await thread_members(sql, owner_id, [note_id])).get(note_id) ?? [];
	if (!members.some((m) => m.id === note_id)) {
		return [];
	}
	return entries_of(members, await child_orders(sql, members.map((m) => m.id)));
}

/** @returns whether each of the notes, deleted or not, is in the thread which starts with `root_id` */
async function all_in_thread(sql: Sql, root_id: number, note_ids: readonly number[]): Promise<boolean> {
	const [row] = await sql`
		WITH RECURSIVE up AS (
			SELECT id, parent_id FROM pkm.notes WHERE id = ANY (${note_ids}::int[])
			UNION
			SELECT n.id, n.parent_id FROM pkm.notes AS n JOIN up ON n.id = up.parent_id
		)
		SELECT bool_and(id = ${root_id}) AS all_in FROM up WHERE parent_id IS NULL
	`;
	return row!["all_in"] !== false;
}

/**
 * @param note_id any note of the thread
 * @param origins origins whose /n/<id> URLs are notes
 * @throws NoteNotFoundError, also for a deleted note which the thread no
 *         longer shows; OutlineTooLongError
 */
export async function get_outline(sql: postgres.Sql, owner_id: number, note_id: number, origins: readonly string[]): Promise<OutlinePage> {
	// All as of one moment, so that no entry is missing its note
	return await sql.begin("ISOLATION LEVEL REPEATABLE READ READ ONLY", async (tx) => {
		const entries = await load_entries(tx, owner_id, note_id);
		if (entries.length === 0) {
			throw new NoteNotFoundError(note_id);
		}
		if (entries.length > MAX_OUTLINE) {
			throw new OutlineTooLongError(entries.length);
		}
		const notes = await get_notes(tx, owner_id, entries.flatMap((e) => e.deleted ? [] : [e.id]));
		return { entries, notes, related: await find_related(tx, owner_id, notes, origins) };
	});
}

/**
 * @param id a note's id as a change has it: 0 for the entry which the change makes
 * @param created_id the id of the note made for that entry, or null if none was made yet
 */
function real_id(id: number, created_id: number | null): number {
	if (id !== 0) {
		return id;
	}
	A(created_id !== null, "0 stands for an entry which wasn't made");
	return created_id;
}

/**
 * Make a change within a transaction.
 * @returns the id of the note made, or null
 * @throws OutlineConflictError, OutlineTooLongError, EmptyNoteError, NoteNotFoundError
 */
async function apply_change(tx: Sql, owner_id: number, change: OutlineChange): Promise<number | null> {
	const { root_id, create, edits, children, restore } = change;
	const named = new Set([
		root_id, ...restore, ...edits.map((e) => e.id), ...change.delete.map((d) => d.id),
		...children.flatMap((c) => [c.parent_id, ...c.before.map(([id]) => id), ...c.after.map(([id]) => id)]),
	]);
	named.delete(0);
	// While a note is locked, no one else can edit, move, or delete it, or have another note reply to it
	const locked = await tx`
		SELECT id, revision, delete_time IS NOT NULL AS deleted FROM pkm.notes
		WHERE id = ANY (${[...named]}::int[]) AND owner_id = ${owner_id}
		ORDER BY id FOR UPDATE
	`;
	const found = new Map(locked.map((row) => [row["id"] as number, { revision: row["revision"] as number, deleted: row["deleted"] as boolean }]));

	const entries = await load_entries(tx, owner_id, root_id);
	if (entries.length === 0) {
		throw new NoteNotFoundError(root_id);
	}
	if (create !== null && entries.length >= MAX_OUTLINE) {
		throw new OutlineTooLongError(entries.length + 1);
	}
	const shown = new Set(entries.map((e) => e.id));
	const hidden = [...named].filter((id) => !shown.has(id));
	const places = child_places(entries);
	const as_expected = entries[0]!.id === root_id
		&& hidden.every((id) => found.get(id)?.deleted === true) && await all_in_thread(tx, root_id, hidden)
		&& children.every((c) => c.parent_id === 0 || (same_places(places.get(c.parent_id) ?? [], c.before) && found.get(c.parent_id)?.deleted === c.parent_deleted))
		&& [...edits, ...change.delete].every((e) => shown.has(e.id) && found.get(e.id)?.deleted === false && found.get(e.id)?.revision === e.expected_revision)
		&& restore.every((id) => found.get(id)?.deleted === true);
	if (!as_expected) {
		throw new OutlineConflictError();
	}

	if (restore.length > 0) {
		await tx`UPDATE pkm.notes SET delete_time = NULL WHERE id = ANY (${restore}::int[])`;
	}

	let created_id: number | null = null;
	if (create !== null) {
		if (create.body.trim() === "") {
			throw new EmptyNoteError();
		}
		const parent = children.find((c) => c.after.some(([id]) => id === 0));
		A(parent !== undefined, "the new entry is in no list");
		const [row] = await tx`
			INSERT INTO pkm.notes (owner_id, parent_id, format, body)
			VALUES (${owner_id}, ${parent.parent_id}, ${create.format}, ${create.body})
			RETURNING id
		`;
		created_id = row!["id"] as number;
	}

	for (const { id, body } of edits) {
		if (body.trim() === "") {
			throw new EmptyNoteError();
		}
		// A trigger refuses to change the agent alone
		await tx`UPDATE pkm.notes SET body = ${body}, agent = NULL WHERE id = ${id} AND body != ${body}`;
	}

	const lists = children.map((c) => ({
		parent_id: real_id(c.parent_id, created_id),
		places:    c.after.map(([id, skipped]) => ({ id: real_id(id, created_id), skipped })),
	}));
	const placed = lists.flatMap((l) => l.places.map((p) => ({ id: p.id, parent_id: l.parent_id })));
	// All in one statement, as the notes which a half of it left could form a cycle
	await tx`
		UPDATE pkm.notes SET parent_id = placed.parent_id
		FROM unnest(${placed.map((p) => p.id)}::int[], ${placed.map((p) => p.parent_id)}::int[]) AS placed (id, parent_id)
		WHERE notes.id = placed.id AND notes.parent_id IS DISTINCT FROM placed.parent_id
	`;
	for (const list of lists) {
		if (list.places.length === 0) {
			await tx`DELETE FROM pkm.child_orders WHERE parent_id = ${list.parent_id}`;
		} else {
			const child_ids      = list.places.map((p) => p.id);
			const skipped_levels = list.places.map((p) => p.skipped);
			await tx`
				INSERT INTO pkm.child_orders (parent_id, child_ids, skipped_levels)
				VALUES (${list.parent_id}, ${child_ids}::int[], ${skipped_levels}::int[])
				ON CONFLICT (parent_id) DO UPDATE SET child_ids = EXCLUDED.child_ids, skipped_levels = EXCLUDED.skipped_levels
			`;
		}
	}

	if (change.delete.length > 0) {
		await tx`UPDATE pkm.notes SET delete_time = now() WHERE id = ANY (${change.delete.map((d) => d.id)}::int[])`;
	}

	// The lists are as asked for only if nothing else was there, such as a
	// reply to a deleted entry which the browser hadn't heard of
	const now = child_places(await load_entries(tx, owner_id, root_id));
	const as_asked = lists.every((l) => same_places(now.get(l.parent_id) ?? [], l.places.map((p) => [p.id, p.skipped])));
	if (!as_asked) {
		throw new OutlineConflictError();
	}
	return created_id;
}

/**
 * Make all of a change to an outline, or none of it.
 * @param origins origins whose /n/<id> URLs are notes
 * @throws OutlineConflictError if the outline isn't as the change expects it,
 *         OutlineTooLongError, EmptyNoteError, NoteNotFoundError if the thread is gone
 */
export async function change_outline(sql: postgres.Sql, owner_id: number, change: OutlineChange, origins: readonly string[]): Promise<OutlineAnswer> {
	const run = async () => await sql.begin(async (tx) => {
		const created_id = await apply_change(tx, owner_id, change);
		const before = new Map(change.children.flatMap((c) => c.before.map(([id]) => [id, c.parent_id] as const)));
		const moved  = change.children.flatMap((c) => c.after.flatMap(([id]) => id === 0 || before.get(id) === c.parent_id ? [] : [id]));
		const notes  = await get_notes(tx, owner_id, new Set([...(created_id === null ? [] : [created_id]), ...change.edits.map((e) => e.id), ...change.restore, ...moved]));
		const parents = change.children.map((c) => c.parent_id).filter((id) => id !== 0);
		return { created_id, notes, related: await find_related(tx, owner_id, notes, origins, parents) };
	}).catch((error: unknown) => {
		if (error instanceof PostgresError && error.code === "P0001") {
			// One of the schema's triggers refused it: it moves an entry which was deleted elsewhere, or its lists contradict each other
			log.warn("refused a change to the outline of note {root_id}: {error}", { root_id: change.root_id, error });
			throw new OutlineConflictError();
		}
		throw error;
	});
	let answer: OutlineAnswer;
	try {
		answer = await run();
	} catch (error) {
		if (!(error instanceof PostgresError) || error.code !== "40P01") {
			throw error;
		}
		log.warn("changing the outline of note {root_id} deadlocked with another change; trying again", { root_id: change.root_id });
		answer = await run();
	}
	log.info("changed the outline of note {root_id}: created {created_id}, edited {edited}, ordered the replies to {parents}, deleted {deleted}, restored {restored}", {
		root_id: change.root_id, created_id: answer.created_id, edited: change.edits.map((e) => e.id),
		parents: change.children.map((c) => c.parent_id), deleted: change.delete.map((d) => d.id), restored: change.restore,
	});
	return answer;
}
