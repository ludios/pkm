import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
	MAX_OUTLINE, RefusedError, apply_changes, child_places, children_changes, delete_subtrees, end_of, entries_of, index_of, insert_entry, move_subtrees,
	parent_ids, parent_of, place_after, place_below, shift_levels, sibling_of, tab_levels, type Entries, type Entry,
} from "./outline.ts";

/** Enough for the rare outlines, such as one with a deleted entry whose only child is promoted */
const RUNS = { numRuns: 2000 };

const NAMES = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/**
 * @param drawing one entry on each line, a capital letter indented two spaces
 *                a level; one with an x after it is deleted
 * @returns the outline drawn, under a root with the id 0; A's id is 1, B's 2, …
 */
function outline(drawing: string): Entry[] {
	const lines = drawing.split("\n").filter((l) => l.trim() !== "");
	const margin = Math.min(...lines.map((l) => l.search(/\S/)));
	const entries = lines.map((line) => {
		const [name, mark] = line.trim().split(" ");
		return { id: NAMES.indexOf(name!) + 1, level: (line.search(/\S/) - margin) / 2 + 1, deleted: mark === "x" };
	});
	return [{ id: 0, level: 0, deleted: false }, ...entries];
}

/** @returns the outline as `outline` takes it, with only spaces for the margin */
function draw(entries: Entries): string {
	return entries.slice(1).map((e) => `${"  ".repeat(e.level - 1)}${NAMES[e.id - 1]}${e.deleted ? " x" : ""}`).join("\n");
}

/** @returns the index of the entry with the name */
function at(entries: Entries, name: string): number {
	return index_of(entries, NAMES.indexOf(name) + 1);
}

/** @returns `drawing` without its margin */
function flush(drawing: string): string {
	return draw(outline(drawing));
}

/** Any outline of up to 12 entries, five levels, and skipped levels; those which are deleted have one below which isn't */
function any_outline(with_deleted: boolean): fc.Arbitrary<Entry[]> {
	return fc.array(fc.record({ level: fc.integer({ min: 1, max: 5 }), deleted: with_deleted ? fc.boolean() : fc.constant(false) }), { maxLength: 12 }).map((given) => {
		const entries: Entry[] = [{ id: 100, level: 0, deleted: false }, ...given.map((e, i) => ({ id: i + 1, ...e }))];
		return entries.map(({ id, level, deleted }, i) => ({ id, level, deleted: deleted && entries.slice(i + 1, end_of(entries, i)).some((below) => !below.deleted) }));
	});
}

/** @returns what the command makes, or null if it's refused */
function attempt(command: () => Entry[]): Entry[] | null {
	try {
		return command();
	} catch (e) {
		if (e instanceof RefusedError) {
			return null;
		}
		throw e;
	}
}

/** Every command on a selection of siblings, by a name */
const COMMANDS: Record<string, (entries: Entries, first: number, last: number) => Entry[]> = {
	promote:         (e, first) => shift_levels(e, first, first, -1, false),
	demote:          (e, first) => shift_levels(e, first, first, 1, false),
	promote_subtree: (e, first, last) => shift_levels(e, first, last, -1, true),
	demote_subtree:  (e, first, last) => shift_levels(e, first, last, 1, true),
	up:              (e, first, last) => move_subtrees(e, first, last, -1),
	down:            (e, first, last) => move_subtrees(e, first, last, 1),
	delete:          (e, first, last) => delete_subtrees(e, first, last),
	new_after:       (e, first) => insert_entry(e, 999, place_after(e, first)),
	new_below:       (e, first) => insert_entry(e, 999, place_below(e, first)),
};

/** An outline, a run of siblings in it, and a command */
function any_command(with_deleted: boolean): fc.Arbitrary<{ entries: Entry[]; first: number; last: number; name: string }> {
	return fc.record({ entries: any_outline(with_deleted), pick: fc.nat(), more: fc.nat({ max: 3 }), name: fc.constantFrom(...Object.keys(COMMANDS)) }).map(({ entries, pick, more, name }) => {
		const first = pick % entries.length;
		let last = first;
		for (let i = 0; i < more && sibling_of(entries, last, 1) !== -1; i++) {
			last = sibling_of(entries, last, 1);
		}
		return { entries, first, last, name };
	});
}

describe("an outline", () => {
	it("has each entry under the nearest one above it at a lower level, whatever levels are skipped", async () => {
		await fc.assert(fc.property(any_outline(true), (entries) => {
			const parents = parent_ids(entries);
			for (const [i, entry] of entries.entries()) {
				const parent = entries.slice(0, i).findLast((e) => e.level < entry.level);
				expect(parents.get(entry.id)).toBe(parent?.id ?? null);
				expect(entries[parent_of(entries, i)]?.id).toBe(parent?.id);
			}
		}), RUNS);
	});

	it("is the same once stored as each note's parent and each parent's list, and loaded", async () => {
		await fc.assert(fc.property(any_outline(true), (entries) => {
			const parents = parent_ids(entries);
			const members = entries.map((e) => ({ id: e.id, parent_id: parents.get(e.id)!, deleted: e.deleted })).toSorted((a, b) => a.id - b.id);
			const orders = [...child_places(entries)].map(([parent_id, places]) => ({ parent_id, child_ids: places.map((p) => p[0]), skipped_levels: places.map((p) => p[1]) }));
			expect(entries_of(members, orders)).toEqual(entries);
		}), RUNS);
	});

	it("never has a child which skips more levels than the one before it", async () => {
		await fc.assert(fc.property(any_outline(true), (entries) => {
			for (const places of child_places(entries).values()) {
				const skipped = places.map((p) => p[1]);
				expect(skipped).toEqual(skipped.toSorted((a, b) => b - a));
			}
		}), RUNS);
	});
});

describe("a command", () => {
	it("leaves every entry which it doesn't delete, once, and any change to the lists leads to the same outline", async () => {
		await fc.assert(fc.property(any_command(true), ({ entries, first, last, name }) => {
			const after = attempt(() => COMMANDS[name]!(entries, first, last));
			fc.pre(after !== null);
			expect(new Set(after.map((e) => e.id)).size).toBe(after.length);
			expect(after[0]).toEqual(entries[0]);
			const kept = new Set(after.map((e) => e.id));
			expect(name === "delete" || entries.every((e) => e.deleted || kept.has(e.id))).toBe(true);
			const there = children_changes(entries, after);
			const back  = there.map((c) => ({ ...c, before: c.after, after: c.before }));
			expect(apply_changes(entries, there, after)).toEqual(after);
			expect(apply_changes(after, back, entries)).toEqual(entries);
		}), RUNS);
	});

	it("doesn't give a deleted entry another parent, put an entry under a deleted one, or leave a deleted one with nothing below it", async () => {
		await fc.assert(fc.property(any_command(true), ({ entries, first, last, name }) => {
			const after = attempt(() => COMMANDS[name]!(entries, first, last));
			fc.pre(after !== null);
			const before_parents = parent_ids(entries);
			const deleted = new Set(after.filter((e) => e.deleted).map((e) => e.id));
			const moved = [...parent_ids(after)].filter(([id, parent_id]) => before_parents.get(id) !== parent_id);
			expect(moved.filter(([id, parent_id]) => deleted.has(id) || deleted.has(parent_id!))).toEqual([]);
			for (const [i, entry] of after.entries()) {
				expect(entry.deleted && after.slice(i + 1, end_of(after, i)).every((e) => e.deleted)).toBe(false);
			}
		}), RUNS);
	});

	it("keeps the document order when it promotes or demotes", async () => {
		await fc.assert(fc.property(any_command(true), fc.constantFrom("promote", "demote", "promote_subtree", "demote_subtree"), ({ entries, first, last }, name) => {
			const after = attempt(() => COMMANDS[name]!(entries, first, last));
			fc.pre(after !== null);
			// Without a deleted entry which it left with nothing below it
			const left = new Set(after.map((e) => e.id));
			expect(after.map((e) => e.id)).toEqual(entries.map((e) => e.id).filter((id) => left.has(id)));
		}), RUNS);
	});

	it.each([["promote", "demote"], ["demote", "promote"], ["demote_subtree", "promote_subtree"], ["down", "up"], ["up", "down"]])("%s is taken back by %s", async (there, back) => {
		await fc.assert(fc.property(any_command(false), ({ entries, first, last }) => {
			const after = attempt(() => COMMANDS[there]!(entries, first, last));
			fc.pre(after !== null);
			const ids = [entries[first]!.id, entries[last]!.id];
			expect(COMMANDS[back]!(after, index_of(after, ids[0]!), index_of(after, ids[1]!))).toEqual(entries);
		}), RUNS);
	});
});

describe("shift_levels", () => {
	const demoting = outline(`
		S
		X
		  C
		Y`);
	const promoting = outline(`
		P
		  X
		    C
		  Y
		Q`);

	it("demotes a heading alone, and its child with it only if asked", () => {
		const x = at(demoting, "X");
		expect(draw(shift_levels(demoting, x, x, 1, false))).toBe(flush(`
			S
			  X
			  C
			Y`));
		expect(draw(shift_levels(demoting, x, x, 1, true))).toBe(flush(`
			S
			  X
			    C
			Y`));
	});

	it("promotes a heading, which takes in what comes after it and is now deeper", () => {
		const x = at(promoting, "X");
		const alone = shift_levels(promoting, x, x, -1, false);
		expect(draw(alone)).toBe(flush(`
			P
			X
			    C
			  Y
			Q`));
		expect(parent_ids(alone).get(3)).toBe(parent_ids(alone).get(25));
		expect(draw(shift_levels(promoting, x, x, -1, true))).toBe(flush(`
			P
			X
			  C
			  Y
			Q`));
	});

	it("demotes a heading which has nothing above it to go under, up to 1000 levels below its parent", () => {
		let entries = outline("A");
		for (let i = 0; i < 999; i++) {
			entries = shift_levels(entries, 1, 1, 1, false);
		}
		expect(child_places(entries).get(0)).toEqual([[1, 999]]);
		expect(() => shift_levels(entries, 1, 1, 1, false)).toThrow("more than 1000 levels");
	});

	it("refuses to take a heading out of the outline, or to change the root or a deleted entry", () => {
		const entries = outline(`
			A x
			  B
			C`);
		const [root, a, c] = [0, at(entries, "A"), at(entries, "C")];
		expect(() => shift_levels(entries, c, c, -1, true)).toThrow("Already at the highest level");
		expect(() => shift_levels(entries, root, root, 1, true)).toThrow("first heading");
		expect(() => shift_levels(entries, a, a, 1, true)).toThrow("deleted entry can't be");
		expect(() => shift_levels(entries, c, c, 1, false)).toThrow("under a deleted one");
	});

	it("refuses to take a deleted entry under another", () => {
		const entries = outline(`
			A
			  B
			  C x
			    D`);
		const b = at(entries, "B");
		expect(() => shift_levels(entries, b, b, -1, false)).toThrow("move a deleted entry");
	});
});

describe("move_subtrees", () => {
	it("swaps several siblings with the one after them, each with its subtree, and nothing past a higher heading", () => {
		const entries = outline(`
			A
			  B
			  C
			    D
			  E
			    F
			G`);
		const [b, c, e] = [at(entries, "B"), at(entries, "C"), at(entries, "E")];
		expect(draw(move_subtrees(entries, b, c, 1))).toBe(flush(`
			A
			  E
			    F
			  B
			  C
			    D
			G`));
		expect(() => move_subtrees(entries, e, e, 1)).toThrow("Can't move past a higher heading or the end");
		expect(() => move_subtrees(entries, b, b, -1)).toThrow("Can't move past");
		expect(() => move_subtrees(entries, 0, 0, 1)).toThrow("can't be moved");
	});

	it("doesn't take a sibling at another level for one to swap with", () => {
		const entries = outline(`
			A
			    B
			  C`);
		const c = at(entries, "C");
		expect(() => move_subtrees(entries, c, c, -1)).toThrow("Can't move past");
	});
});

describe("delete_subtrees", () => {
	it("takes along the deleted entries above which have nothing left below them", () => {
		const entries = outline(`
			A x
			  B x
			    C
			  D x
			    E
			F`);
		const c = at(entries, "C");
		const without_c = delete_subtrees(entries, c, c);
		expect(draw(without_c)).toBe(flush(`
			A x
			  D x
			    E
			F`));
		const e = at(without_c, "E");
		expect(draw(delete_subtrees(without_c, e, e))).toBe("F");
	});
});

describe("a new entry", () => {
	const entries = outline(`
		A
		  B
		    C
		D`);

	it("goes after the subtree, or right below, where it takes what was under the entry", () => {
		const a = at(entries, "A");
		expect(draw(insert_entry(entries, 26, place_after(entries, a)))).toBe(flush(`
			A
			  B
			    C
			Z
			D`));
		expect(draw(insert_entry(entries, 26, place_below(entries, a)))).toBe(flush(`
			A
			Z
			  B
			    C
			D`));
	});

	it("goes last or first under the root, at the level of the one there", () => {
		const skipping: Entry[] = [[0, 0], [1, 4], [2, 2], [3, 3]].map(([id, level]) => ({ id: id!, level: level!, deleted: false }));
		expect(place_after(skipping, 0)).toEqual({ at: 4, level: 2 });
		expect(place_below(skipping, 0)).toEqual({ at: 1, level: 4 });
		expect(place_after(skipping.slice(0, 1), 0)).toEqual({ at: 1, level: 1 });
		expect(place_below(skipping.slice(0, 1), 0)).toEqual({ at: 1, level: 1 });
	});

	it("is refused under a deleted entry, and in an outline which is full", () => {
		const deleted = outline(`
			A x
			  B`);
		expect(() => insert_entry(deleted, 26, place_after(deleted, 2))).toThrow("under a deleted one");
		const full: Entry[] = Array.from({ length: MAX_OUTLINE }, (_, i) => ({ id: i + 1, level: i === 0 ? 0 : 1, deleted: false }));
		expect(() => insert_entry(full, 9999, place_after(full, 0))).toThrow("more than 5000");
	});

	it("goes with Tab under the entry above, then up a level at a time, and back where it began", () => {
		expect(tab_levels(2, 2)).toEqual([3, 2, 1, 2]);
		expect(tab_levels(3, 2)).toEqual([2, 1, 3]);
		expect(tab_levels(1, 0)).toEqual([1]);
		expect(tab_levels(1, 1)).toEqual([2, 1]);
	});
});
