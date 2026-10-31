// Model-output: Claude Opus 5.5

// A thread's notes as a tree, each reply under the note it replies to.

import { getLogger } from "@logtape/logtape";
import { A } from "ayy";

const log = getLogger(["pkm", "nest"]);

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
	const rows: Nested<T>[] = [];
	const shown = new Set<number>();
	const show = (note: T, depth: number): void => {
		if (shown.has(note.id)) {
			return;
		}
		shown.add(note.id);
		rows.push({ note, depth });
		for (const reply of replies.get(note.id) ?? []) {
			show(reply, depth + 1);
		}
	};
	for (const note of replies.get(null) ?? []) {
		show(note, 0);
	}
	// Notes in a circle of replies, and those below one, as a page's copies of
	// notes can be after some moved elsewhere, are in no tree yet; the first
	// of them left starts one, until none is left
	for (const note of notes) {
		if (!shown.has(note.id)) {
			log.warn("note {id} is in or below a circle of replies", { id: note.id });
			show(note, 0);
		}
	}
	return rows;
}
