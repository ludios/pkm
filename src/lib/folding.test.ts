import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { UNFOLDED, cycle_outline, cycle_subtree, reveal, rows_of, shown_at, type Folds } from "./folding.ts";
import type { Entries } from "./outline.ts";

/** @returns an outline whose entries have these levels, and the ids 1, 2, and so on */
function outline(...levels: number[]): Entries {
	return levels.map((level, i) => ({ id: i + 1, level, deleted: false }));
}

/** @returns the ids of the entries shown, each with a "+" if its text is shown as well */
function shown(entries: Entries, folds: Folds): string {
	return rows_of(entries, folds).map((r) => `${r.id}${folds.text.has(r.id) ? "" : "+"}`).join(" ");
}

// 1 > (2 > (3 > 4), 5), 6
const TREE = outline(0, 1, 2, 3, 2, 1);

describe("rows_of", () => {
	it("gives each entry its depth in the tree, and whether it has children", () => {
		expect(rows_of(outline(0, 3, 1, 2), UNFOLDED).map((r) => [r.id, r.depth, r.has_children])).toEqual([[1, 0, true], [2, 1, false], [3, 1, true], [4, 2, false]]);
	});

	it("leaves out what's below a folded entry", () => {
		expect(rows_of(TREE, { text: new Set(), below: new Set([2, 3]) }).map((r) => r.id)).toEqual([1, 2, 6]);
		expect(rows_of(TREE, { text: new Set(), below: new Set([3, 6]) }).map((r) => r.id)).toEqual([1, 2, 3, 5, 6]);
	});
});

describe("cycle_subtree", () => {
	it("goes from FOLDED to CHILDREN, SUBTREE, and FOLDED", () => {
		const folded = cycle_subtree(TREE, UNFOLDED, 1, true, false)!;
		expect([folded.state, shown(TREE, folded.folds)]).toEqual(["folded", "1+ 2 6+"]);
		const children = cycle_subtree(TREE, folded.folds, 1, true, false)!;
		expect([children.state, shown(TREE, children.folds)]).toEqual(["children", "1+ 2+ 3 5 6+"]);
		const subtree = cycle_subtree(TREE, children.folds, 1, true, true)!;
		expect([subtree.state, shown(TREE, subtree.folds)]).toEqual(["subtree", "1+ 2+ 3+ 4+ 5+ 6+"]);
		// Something else was done in between
		expect(cycle_subtree(TREE, children.folds, 1, true, false)!.state).toBe("folded");
	});

	it("goes from FOLDED to SUBTREE for an entry without children, and does nothing to one without text either", () => {
		const folded = cycle_subtree(TREE, UNFOLDED, 5, true, false)!;
		expect([folded.state, shown(TREE, folded.folds)]).toEqual(["folded", "1+ 2+ 3+ 4+ 5+ 6"]);
		expect(cycle_subtree(TREE, folded.folds, 5, true, false)!.state).toBe("subtree");
		expect(cycle_subtree(TREE, UNFOLDED, 5, false, false)).toBeNull();
	});

	it("opens an entry whose children are hidden and which has no text, whether or not its text was hidden", () => {
		expect(cycle_subtree(TREE, { text: new Set(), below: new Set([2]) }, 1, false, false)!.state).toBe("children");
	});
});

describe("cycle_outline", () => {
	it("goes through OVERVIEW, CONTENTS, and SHOW ALL", () => {
		const overview = cycle_outline(TREE, null);
		expect([overview.state, shown(TREE, overview.folds)]).toEqual(["overview", "1 2 6"]);
		const contents = cycle_outline(TREE, overview.state);
		expect([contents.state, shown(TREE, contents.folds)]).toEqual(["contents", "1 2 3 4 5 6"]);
		const all = cycle_outline(TREE, contents.state);
		expect([all.state, shown(TREE, all.folds)]).toEqual(["all", "1+ 2+ 3+ 4+ 5+ 6+"]);
		expect(cycle_outline(TREE, all.state).state).toBe("overview");
	});
});

describe("reveal", () => {
	it("opens what the entry is under, with the other children there folded", () => {
		const { folds } = cycle_outline(TREE, null);
		expect(shown(TREE, reveal(TREE, folds, 3))).toBe("1 2+ 3+ 4 5 6");
		expect(reveal(TREE, folds, 5)).toBe(folds);
	});

	it("shows any entry of any outline, and shown_at finds the one shown in place of a hidden one", async () => {
		const levels = fc.array(fc.integer({ min: 1, max: 4 }), { maxLength: 8 });
		const ids = fc.uniqueArray(fc.integer({ min: 1, max: 9 }));
		await fc.assert(fc.property(levels, ids, fc.nat(), (rest, below, n) => {
			const entries = outline(0, ...rest);
			const at = n % entries.length;
			const folds = { text: new Set<number>(), below: new Set(below) };
			expect(rows_of(entries, reveal(entries, folds, at)).map((r) => r.id)).toContain(at + 1);
			const seen = rows_of(entries, folds).map((r) => r.id);
			expect(shown_at(entries, folds, at)).toBe(seen.includes(at + 1) ? at : Math.max(...seen.filter((id) => id <= at)) - 1);
		}));
	});
});
