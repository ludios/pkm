// A thread's notes as a tree, each reply under the note it replies to.

import { getLogger } from "@logtape/logtape";
import { A } from "ayy";

const log = getLogger(["pkm", "nest"]);

/** A note in a thread shown as a tree */
export interface Nested<T> {
	note:  T;
	/** How many of the notes above it it's nested under: 0 for one whose parent isn't among them */
	depth: number;
	/** Its depth in an outline, where a note can skip levels below its parent: at least `depth` */
	level: number;
}

/** The order of a note's replies, and the levels they skip, as an outline left them: a row of pkm.child_orders */
export interface ChildOrder {
	/** The note replied to */
	parent_id:      number;
	/** Its replies in order; some may reply to another note by now, and newer ones may be missing */
	child_ids:      number[];
	/** For each of child_ids, how many levels are between the parent's and its own */
	skipped_levels: number[];
}

/**
 * @param notes  a thread's notes, or part of one, oldest first
 * @param orders the thread's rows of pkm.child_orders
 * @returns the same notes, each followed by its replies and theirs, depth
 *          first; a note whose parent isn't among them starts a tree. Of the
 *          replies to a note, the ones which its row lists come first, in its
 *          order, and then the others, oldest first.
 */
export function nest<T extends { id: number; parent_id: number | null }>(notes: readonly T[], orders: readonly ChildOrder[] = []): Nested<T>[] {
	const ids = new Set(notes.map((n) => n.id));
	A.eq(ids.size, notes.length);
	/** Where each listed reply comes among its parent's, and how many levels it skips, by the parent's id and then its own */
	const places = new Map(orders.map((o) => [o.parent_id, new Map(o.child_ids.map((id, i) => [id, { at: i, skipped: o.skipped_levels[i]! }]))]));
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
	for (const [parent, siblings] of replies) {
		const place = parent === null ? undefined : places.get(parent);
		if (place !== undefined) {
			// The sort is stable, so those which aren't listed stay oldest first, after the others
			const at = (note: T): number => place.get(note.id)?.at ?? place.size;
			siblings.sort((a, b) => at(a) - at(b));
		}
	}
	const rows: Nested<T>[] = [];
	const shown = new Set<number>();
	/** Add a note and what's below it; without recursion, as a chain of replies can be thousands deep */
	const show = (first: T): void => {
		/** What is left to add, the next one last */
		const rest: Nested<T>[] = [{ note: first, depth: 0, level: 0 }];
		while (rest.length > 0) {
			const row = rest.pop()!;
			const { id } = row.note;
			if (shown.has(id)) {
				continue;
			}
			shown.add(id);
			rows.push(row);
			for (const reply of (replies.get(id) ?? []).toReversed()) {
				rest.push({ note: reply, depth: row.depth + 1, level: row.level + 1 + (places.get(id)?.get(reply.id)?.skipped ?? 0) });
			}
		}
	};
	for (const note of replies.get(null) ?? []) {
		show(note);
	}
	// Notes in a circle of replies, and those below one, as a page's copies of
	// notes can be after some moved elsewhere, are in no tree yet; the first
	// of them left starts one, until none is left
	for (const note of notes) {
		if (!shown.has(note.id)) {
			log.warn("note {id} is in or below a circle of replies", { id: note.id });
			show(note);
		}
	}
	return rows;
}
