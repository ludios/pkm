// A thread as an outline, and what org-mode's commands do to it; see
// docs/outline.md. An outline is its entries in document order, each with its
// level. As in an org file, those alone say what is under what: an entry's
// parent is the nearest entry above it which has a lower level.

import { A } from "ayy";
import { nest, type ChildOrder } from "./nest.ts";
import type { Format, Note, Related } from "./note.ts";

/** The most entries an outline may have */
export const MAX_OUTLINE = 5000;

/** The most levels which an entry may skip below its parent; pkm.child_orders checks it too */
const MAX_SKIPPED = 999;

/** An entry of an outline: a note of the thread */
export interface Entry {
	/**
	 * The note's id; or, for an entry made on this page, a negative number
	 * which stands for it as long as the page stays
	 */
	id:      number;
	/** 0 for the root, and at least 1 for the others */
	level:   number;
	/** Whether the note is deleted, and shown only because a note below it isn't */
	deleted: boolean;
}

/** An outline: its entries in document order, the first of which is the root */
export type Entries = readonly Entry[];

/** An outline as the server sends it */
export interface OutlinePage {
	entries: Entry[];
	/** The notes of the entries which aren't deleted, in any order */
	notes:   Note[];
	/** What the notes refer to */
	related: Related;
}

/** A child in its parent's list, and how many levels it skips */
export type Place = [id: number, skipped_levels: number];

/** How the children which an outline shows under one note change */
export interface ChildrenChange {
	parent_id: number;
	/** In order; empty if the note wasn't in the outline */
	before:    Place[];
	after:     Place[];
}

/** What one command changes, for the server to make all of or none */
export interface OutlineChange {
	/** The note which is the outline's root */
	root_id:  number;
	/** The entry to make, or null. `children` calls it 0, as a child and as a parent. */
	create:   { body: string; format: Format } | null;
	edits:    { id: number; body: string; expected_revision: number }[];
	/** Each with whether the parent was deleted before, or wasn't there yet */
	children: (ChildrenChange & { parent_deleted: boolean })[];
	delete:   { id: number; expected_revision: number }[];
	/** Deleted entries to bring back */
	restore:  number[];
}

/** What the server answers once it has made a change */
export interface OutlineAnswer {
	/** The id of the entry made, or null */
	created_id: number | null;
	/** Each note which the change created, edited, moved, or brought back */
	notes:      Note[];
	/** What those refer to, and the notes whose children changed */
	related:    Related;
}

/** A command which can't be done, and why, in words for the person who gave it */
export class RefusedError extends Error {
	constructor(why: string) {
		super(why);
		this.name = "RefusedError";
	}
}

/**
 * @param members the notes which a thread shows, oldest first
 * @param orders  the thread's rows of pkm.child_orders
 * @returns the thread as an outline
 */
export function entries_of(members: readonly { id: number; parent_id: number | null; deleted: boolean }[], orders: readonly ChildOrder[]): Entry[] {
	const entries = nest(members, orders).map(({ note, level }) => ({ id: note.id, level, deleted: note.deleted }));
	A.eq(entries.filter((e) => e.level === 0).length, 1);
	return entries;
}

/** @returns the index of the entry with `id`, or -1 */
export function index_of(entries: Entries, id: number): number {
	return entries.findIndex((e) => e.id === id);
}

/** @returns the index right after the subtree of the entry at `at` */
export function end_of(entries: Entries, at: number): number {
	const { level } = entries[at]!;
	let end = at + 1;
	while (end < entries.length && entries[end]!.level > level) {
		end++;
	}
	return end;
}

/** @returns the index of the parent of the entry at `at`; -1 for the root */
export function parent_of(entries: Entries, at: number): number {
	return entries.findLastIndex((e, i) => i < at && e.level < entries[at]!.level);
}

/** @returns the index of the entry's previous sibling (`by` -1) or next one (1) at the same level, or -1 */
export function sibling_of(entries: Entries, at: number, by: -1 | 1): number {
	const { level } = entries[at]!;
	const sibling = by === 1 ? end_of(entries, at) : entries.findLastIndex((e, i) => i < at && e.level <= level);
	return entries[sibling]?.level === level ? sibling : -1;
}

/** @returns the children of each entry which has any, in order, by its id */
export function child_places(entries: Entries): Map<number, Place[]> {
	const lists = new Map<number, Place[]>();
	/** The entry last seen, and those above it in the tree, from the root */
	const path: Entry[] = [];
	for (const entry of entries) {
		while (path.length > 0 && path.at(-1)!.level >= entry.level) {
			path.pop();
		}
		const parent = path.at(-1);
		if (parent !== undefined) {
			const place: Place = [entry.id, entry.level - parent.level - 1];
			const list = lists.get(parent.id);
			if (list === undefined) {
				lists.set(parent.id, [place]);
			} else {
				list.push(place);
			}
		}
		path.push(entry);
	}
	return lists;
}

/** @returns each entry's parent's id, by the entry's id; null for the root's */
export function parent_ids(entries: Entries): Map<number, number | null> {
	const parents = new Map<number, number | null>();
	for (const [parent_id, places] of child_places(entries)) {
		for (const [id] of places) {
			parents.set(id, parent_id);
		}
	}
	const root = entries[0];
	if (root !== undefined) {
		parents.set(root.id, null);
	}
	return parents;
}

/** @returns whether two lists have the same children, in the same order, at the same levels */
export function same_places(a: readonly Place[], b: readonly Place[]): boolean {
	return a.length === b.length && a.every(([id, skipped], i) => id === b[i]![0] && skipped === b[i]![1]);
}

/** @returns whether two outlines have the same entries, in the same order, at the same levels */
export function same_entries(a: Entries, b: Entries): boolean {
	return a.length === b.length && a.every((e, i) => e.id === b[i]!.id && e.level === b[i]!.level && e.deleted === b[i]!.deleted);
}

/** @returns how the lists of children differ between two outlines of one thread, for each entry of either whose list does */
export function children_changes(before: Entries, after: Entries): ChildrenChange[] {
	const old_lists = child_places(before);
	const new_lists = child_places(after);
	return [...new Set([...old_lists.keys(), ...new_lists.keys()])]
		.map((parent_id) => ({ parent_id, before: old_lists.get(parent_id) ?? [], after: new_lists.get(parent_id) ?? [] }))
		.filter((change) => !same_places(change.before, change.after));
}

/**
 * @param entries an outline
 * @param changes changes to its lists of children
 * @param added   the entries which the lists bring in
 * @returns the outline once changed, or null if a list isn't as the change
 *          expects it, or is of an entry which isn't there
 */
export function apply_changes(entries: Entries, changes: readonly ChildrenChange[], added: Entries): Entry[] | null {
	const lists = child_places(entries);
	const deleted = new Map([...entries, ...added].map((e) => [e.id, e.deleted]));
	for (const { parent_id, before, after } of changes) {
		if (!deleted.has(parent_id) || !same_places(lists.get(parent_id) ?? [], before) || after.some(([id]) => !deleted.has(id))) {
			return null;
		}
		lists.set(parent_id, after);
	}
	const result: Entry[] = [];
	/** What is left to add, the next one last */
	const rest: Entry[] = [entries[0]!];
	while (rest.length > 0) {
		const entry = rest.pop()!;
		result.push(entry);
		if (result.length > deleted.size) {
			return null;
		}
		for (const [id, skipped] of (lists.get(entry.id) ?? []).toReversed()) {
			rest.push({ id, level: entry.level + 1 + skipped, deleted: deleted.get(id)! });
		}
	}
	return result;
}

/** @returns the entries without the deleted ones which no longer have an entry below them which isn't */
function pruned(entries: Entries): Entry[] {
	const kept: Entry[] = [];
	for (const entry of entries.toReversed()) {
		// What was kept last comes right after it, so it's below it if it's deeper
		if (!entry.deleted || (kept.length > 0 && kept.at(-1)!.level > entry.level)) {
			kept.push(entry);
		}
	}
	return kept.toReversed();
}

/**
 * @returns `after`, without the deleted entries which have nothing left below them
 * @throws RefusedError if a command which made it of `before` would give a
 *         deleted entry another parent, put an entry under a deleted one, or
 *         have one skip too many levels
 */
function checked(before: Entries, after: Entry[]): Entry[] {
	const old_parents = parent_ids(before);
	const by_id = new Map(after.map((e) => [e.id, e]));
	for (const [id, parent_id] of parent_ids(after)) {
		const entry = by_id.get(id)!;
		const parent = parent_id === null ? undefined : by_id.get(parent_id);
		if (parent === undefined) {
			continue;
		}
		if (entry.level - parent.level - 1 > MAX_SKIPPED) {
			throw new RefusedError("An entry can't be more than 1000 levels below its parent");
		}
		if (old_parents.get(id) !== parent_id) {
			if (entry.deleted) {
				throw new RefusedError("That would move a deleted entry, which can't change");
			}
			if (parent.deleted) {
				throw new RefusedError("That would put an entry under a deleted one");
			}
		}
	}
	return pruned(after);
}

/**
 * Promote or demote entries.
 * @param first the index of the first
 * @param last  the index of the last one, a sibling of `first`'s, or `first`
 * @param by    -1 to promote, 1 to demote
 * @param whole whether everything below goes along, as it always does with several
 * @throws RefusedError
 */
export function shift_levels(entries: Entries, first: number, last: number, by: -1 | 1, whole: boolean): Entry[] {
	const { level } = entries[first]!;
	if (level === 0) {
		throw new RefusedError("The outline's first heading can't be promoted or demoted");
	}
	const end = whole || first !== last ? end_of(entries, last) : last + 1;
	if (entries.slice(first, last + 1).some((e) => e.deleted && e.level === level)) {
		throw new RefusedError("A deleted entry can't be promoted or demoted");
	}
	if (level + by < 1) {
		throw new RefusedError("Already at the highest level");
	}
	return checked(entries, entries.map((e, i) => i >= first && i < end ? { ...e, level: e.level + by } : e));
}

/**
 * Swap siblings, each with its subtree, with the sibling before or after them.
 * @param first the index of the first sibling
 * @param last  the index of the last one, or `first`
 * @param by    -1 to move them up, 1 to move them down
 * @throws RefusedError
 */
export function move_subtrees(entries: Entries, first: number, last: number, by: -1 | 1): Entry[] {
	if (first === 0) {
		throw new RefusedError("The outline's first heading can't be moved");
	}
	const other = by === 1 ? sibling_of(entries, last, 1) : sibling_of(entries, first, -1);
	if (other === -1) {
		throw new RefusedError("Can't move past a higher heading or the end");
	}
	const [start, middle, end] = by === 1 ? [first, other, end_of(entries, other)] : [other, first, end_of(entries, last)];
	return [...entries.slice(0, start), ...entries.slice(middle, end), ...entries.slice(start, middle), ...entries.slice(end)];
}

/**
 * Delete siblings, each with its subtree.
 * @param first the index of the first sibling
 * @param last  the index of the last one, or `first`
 * @throws RefusedError
 */
export function delete_subtrees(entries: Entries, first: number, last: number): Entry[] {
	if (first === 0) {
		throw new RefusedError("The outline's first heading can't be deleted here");
	}
	return pruned([...entries.slice(0, first), ...entries.slice(end_of(entries, last))]);
}

/** Where a new entry goes: before the entry which has the index now, and at which level */
export interface NewPlace {
	at:    number;
	level: number;
}

/** @returns the place after the subtree of the entry at `at`, at its level; for the root, its last child's */
export function place_after(entries: Entries, at: number): NewPlace {
	if (at === 0) {
		let level = 1;
		for (let child = 1; child < entries.length; child = end_of(entries, child)) {
			({ level } = entries[child]!);
		}
		return { at: entries.length, level };
	}
	return { at: end_of(entries, at), level: entries[at]!.level };
}

/** @returns the place right after the entry at `at`, before what's below it, at its level; for the root, its first child's */
export function place_below(entries: Entries, at: number): NewPlace {
	return { at: at + 1, level: at === 0 ? entries[1]?.level ?? 1 : entries[at]!.level };
}

/**
 * Put in a new entry.
 * @throws RefusedError
 */
export function insert_entry(entries: Entries, id: number, { at, level }: NewPlace): Entry[] {
	A.gte(at, 1);
	A.gte(level, 1);
	if (entries.length >= MAX_OUTLINE) {
		throw new RefusedError(`An outline can't have more than ${MAX_OUTLINE} entries`);
	}
	return checked(entries, [...entries.slice(0, at), { id, level, deleted: false }, ...entries.slice(at)]);
}

/**
 * Put in a new entry where an earlier page had it.
 * @param changes how it changed the lists of children there
 * @returns null if it can't go there, as when the entry which it was under is gone
 */
export function reinsert_entry(entries: Entries, id: number, changes: readonly ChildrenChange[]): Entry[] | null {
	const result = entries.length >= MAX_OUTLINE ? null : apply_changes(entries, changes, [{ id, level: 1, deleted: false }]);
	if (result === null || index_of(result, id) === -1) {
		return null;
	}
	try {
		return checked(entries, result);
	} catch (error) {
		if (!(error instanceof RefusedError)) {
			throw error;
		}
		return null;
	}
}

/**
 * The levels which Tab gives to a new entry, in turn: under the entry above
 * it, then up a level at a time to the highest, then back where it began, if
 * that's another one.
 * @param start the level it began at
 * @param above the level of the entry shown above it
 */
export function tab_levels(start: number, above: number): number[] {
	const levels = Array.from({ length: above + 1 }, (_, i) => above + 1 - i);
	const others = levels[0] === start ? levels.slice(1) : levels;
	return others.at(-1) === start ? others : [...others, start];
}

/** What one command did to an outline, with enough to do it again and to take it back */
export interface Step {
	before: Entries;
	after:  Entries;
	/** The entries whose bodies it changed */
	edits:  { id: number; before: string; after: string }[];
	/** The entry which it made, whose id is negative, or null */
	made:   { id: number; body: string; format: Format } | null;
}

/** @returns the step which takes `step` back */
export function reversed({ before, after, edits, made }: Step): Step {
	return { before: after, after: before, edits: edits.map((e) => ({ id: e.id, before: e.after, after: e.before })), made };
}

/**
 * @param root_id   the id of the outline's root
 * @param step      what to ask the server for; the server has done every step before it
 * @param note_ids  the notes which were made for entries, by the entries' negative ids
 * @param revisions each note's revision, by its id
 */
export function change_of(root_id: number, step: Step, note_ids: ReadonlyMap<number, number>, revisions: ReadonlyMap<number, number>): OutlineChange {
	const { before, after, edits, made } = step;
	const live_before = new Set(before.filter((e) => !e.deleted).map((e) => e.id));
	const live_after  = new Set(after.filter((e) => !e.deleted).map((e) => e.id));
	const making = made !== null && live_after.has(made.id) && !note_ids.has(made.id) ? made : null;
	/** @returns the id of the entry's note, or 0 for the entry to make */
	const id_of = (id: number): number => {
		const note_id = id > 0 ? id : note_ids.get(id);
		A(note_id !== undefined || id === making?.id, `entry ${id} has no note yet`);
		return note_id ?? 0;
	};
	const at_revision = (id: number): { id: number; expected_revision: number } => {
		const revision = revisions.get(id_of(id));
		A(revision !== undefined, `the revision of entry ${id} isn't known`);
		return { id: id_of(id), expected_revision: revision };
	};
	const to_places = (places: Place[]): Place[] => places.map(([id, skipped]) => [id_of(id), skipped]);
	return {
		root_id,
		create:   making === null ? null : { body: making.body, format: making.format },
		edits:    edits.map((e) => Object.assign(at_revision(e.id), { body: e.after })),
		children: children_changes(before, after).map((c) => ({ parent_id: id_of(c.parent_id), parent_deleted: !live_before.has(c.parent_id), before: to_places(c.before), after: to_places(c.after) })),
		delete:   [...live_before].filter((id) => !live_after.has(id)).map(at_revision),
		restore:  [...live_after].filter((id) => !live_before.has(id) && id !== making?.id).map(id_of),
	};
}
