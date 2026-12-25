// What is folded away in an outline, and what org-mode's Tab and Shift+Tab
// do to that. See docs/outline.md.

import { A } from "ayy";
import { end_of, parent_of, type Entries, type Entry } from "./outline.ts";

/** What is hidden in an outline, by the entries' ids */
export interface Folds {
	/** The entries whose own text is hidden */
	text:  ReadonlySet<number>;
	/** The entries whose subtrees are hidden, but for themselves */
	below: ReadonlySet<number>;
}

export const UNFOLDED: Folds = { text: new Set(), below: new Set() };

/** An entry which isn't hidden, as the outline shows it */
export interface Row extends Entry {
	/** How many entries it's under in the tree; less than its level if levels are skipped */
	depth:        number;
	has_children: boolean;
}

/** @returns the entries which aren't hidden, in document order */
export function rows_of(entries: Entries, folds: Folds): Row[] {
	const rows: Row[] = [];
	/** The levels of the entries which the last row is under, and its own */
	const path: number[] = [];
	/** The level of the entry whose subtree is being passed over as hidden */
	let hidden_under = Infinity;
	for (const [i, { id, level, deleted }] of entries.entries()) {
		if (level > hidden_under) {
			continue;
		}
		hidden_under = folds.below.has(id) ? level : Infinity;
		while (path.length > 0 && path.at(-1)! >= level) {
			path.pop();
		}
		rows.push({ id, level, deleted, depth: path.length, has_children: (entries[i + 1]?.level ?? 0) > level });
		path.push(level);
	}
	return rows;
}

/** @returns the index of the entry itself if it isn't hidden, or else of the nearest entry which it's under and which isn't */
export function shown_at(entries: Entries, folds: Folds, at: number): number {
	let shown = at;
	for (let i = parent_of(entries, at); i !== -1; i = parent_of(entries, i)) {
		if (folds.below.has(entries[i]!.id)) {
			shown = i;
		}
	}
	return shown;
}

/** @returns the indexes of the children of the entry at `at` */
function children_of(entries: Entries, at: number): number[] {
	const children: number[] = [];
	for (let i = at + 1; i < end_of(entries, at); i = end_of(entries, i)) {
		children.push(i);
	}
	return children;
}

/**
 * Show the text of the entry at `at`, and its children, each of them folded
 * @param except the index of a child to leave as it is
 */
function show_children(entries: Entries, folds: Folds, at: number, except = -1): Folds {
	const { id } = entries[at]!;
	const folded = children_of(entries, at).filter((i) => i !== except).map((i) => entries[i]!.id);
	const text  = new Set([...folds.text, ...folded]);
	const below = new Set([...folds.below, ...folded]);
	text.delete(id);
	below.delete(id);
	return { text, below };
}

/** @returns the folds with everything opened which hides the entry at `at` */
export function reveal(entries: Entries, folds: Folds, at: number): Folds {
	let result = folds;
	let child = at;
	for (let i = parent_of(entries, at); i !== -1; i = parent_of(entries, i)) {
		if (result.below.has(entries[i]!.id)) {
			result = show_children(entries, result, i, child);
		}
		child = i;
	}
	return result;
}

/** What Tab made of an entry's subtree: only its heading; its text and its children's headings; or everything */
export type SubtreeState = "folded" | "children" | "subtree";

/**
 * What Tab does to the entry at `at`
 * @param has_text whether the entry has anything but its heading
 * @param again    whether the command before this one was Tab on the same entry, and made it "children"
 * @returns null if the entry has nothing to fold
 */
export function cycle_subtree(entries: Entries, folds: Folds, at: number, has_text: boolean, again: boolean): { folds: Folds; state: SubtreeState } | null {
	const { id } = entries[at]!;
	const end = end_of(entries, at);
	const has_children = end > at + 1;
	if (!has_text && !has_children) {
		return null;
	}
	const all_hidden = (!has_text || folds.text.has(id)) && (!has_children || folds.below.has(id));
	if (all_hidden && has_children) {
		return { folds: show_children(entries, folds, at), state: "children" };
	}
	const text  = new Set(folds.text);
	const below = new Set(folds.below);
	if (all_hidden || again) {
		for (const entry of entries.slice(at, end)) {
			text.delete(entry.id);
			below.delete(entry.id);
		}
		return { folds: { text, below }, state: "subtree" };
	}
	text.add(id);
	below.add(id);
	return { folds: { text, below }, state: "folded" };
}

/** What Shift+Tab made of an outline: the headings of the root and its children; every heading; or everything */
export type OutlineState = "overview" | "contents" | "all";

/**
 * What Shift+Tab does
 * @param last what it made of the outline, if it was the command before this one, or null
 */
export function cycle_outline(entries: Entries, last: OutlineState | null): { folds: Folds; state: OutlineState } {
	A.gte(entries.length, 1);
	const all = new Set(entries.map((e) => e.id));
	switch (last) {
		case "overview":
			return { folds: { text: all, below: new Set() }, state: "contents" };
		case "contents":
			return { folds: UNFOLDED, state: "all" };
		case "all":
		case null: {
			const below = new Set(all);
			below.delete(entries[0]!.id);
			return { folds: { text: all, below }, state: "overview" };
		}
	}
}
