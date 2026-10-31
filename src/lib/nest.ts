// Model-output: Claude Opus 5.5

// A thread's notes as a tree, each reply under the note it replies to.

import { A } from "ayy";

/** A note in a thread shown as a tree */
export interface Nested<T> {
	note:  T;
	/** How many of the notes above it it's nested under: 0 for one whose parent isn't among them */
	depth: number;
}

/**
 * @param notes a thread's notes, or part of one, in the order which replies
 *              to the same note are to keep, e.g. oldest first
 * @returns the same notes, each followed by its replies and theirs, depth
 *          first; a note whose parent isn't among them starts a tree
 */
export function nest<T extends { id: number; parent_id: number | null }>(notes: readonly T[]): Nested<T>[] {
	const ids = new Set(notes.map((n) => n.id));
	A.eq(ids.size, notes.length);
	/** Each note's replies by its id; null's are the notes which start a tree */
	const replies = new Map<number | null, T[]>();
	for (const note of notes) {
		const parent = note.parent_id !== null && ids.has(note.parent_id) ? note.parent_id : null;
		const siblings = replies.get(parent);
		if (siblings === undefined) {
			replies.set(parent, [note]);
		} else {
			siblings.push(note);
		}
	}
	/**
	 * @param parent a note's id, or null for the notes which start a tree
	 * @returns its replies at `depth`, the last first
	 */
	const below = (parent: number | null, depth: number): Nested<T>[] => (replies.get(parent) ?? []).map((note) => ({ note, depth })).toReversed();
	const rows: Nested<T>[] = [];
	/** The notes still to show, the next one last */
	const pending = below(null, 0);
	while (pending.length > 0) {
		const row = pending.pop()!;
		rows.push(row);
		pending.push(...below(row.note.id, row.depth + 1));
	}
	// Notes replying to each other in a circle start no tree, and would be left out
	A.eq(rows.length, notes.length);
	return rows;
}
