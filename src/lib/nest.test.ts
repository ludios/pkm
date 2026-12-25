import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { nest, type Nested } from "./nest.ts";

type Stub = { id: number; parent_id: number | null };

/** @returns notes with ids 1, 2, … replying to `parents`' ids in turn */
function notes(parents: (number | null)[]): Stub[] {
	return parents.map((parent_id, i) => ({ id: i + 1, parent_id }));
}

/** @returns each row as [id, depth] */
function shape(rows: Nested<Stub>[]): [number, number][] {
	return rows.map((r) => [r.note.id, r.depth]);
}

describe("nest", () => {
	it("puts each reply under the note it replies to, a level deeper", () => {
		// 1 ─ 2 ─ 4
		//   └ 3 ─ 5
		//       └ 6
		expect(shape(nest(notes([null, 1, 1, 2, 3, 3])))).toEqual([[1, 0], [2, 1], [4, 2], [3, 1], [5, 2], [6, 2]]);
	});

	it("nests a chain one level for each reply", () => {
		expect(shape(nest(notes([null, 1, 2, 3])))).toEqual([[1, 0], [2, 1], [3, 2], [4, 3]]);
		const deep = nest(notes(Array.from({ length: 20_000 }, (_, i) => i === 0 ? null : i)));
		expect(deep.at(-1)).toMatchObject({ depth: 19_999, note: { id: 20_000 } });
	});

	it("starts a tree at each note whose parent isn't among them, in their order", () => {
		// As in part of a long thread: 1 and 2 reply to notes before it
		expect(shape(nest(notes([90, 91, 1, 2])))).toEqual([[1, 0], [3, 1], [2, 0], [4, 1]]);
	});

	it("keeps their order among replies to the same note", () => {
		const rows = nest([{ id: 5, parent_id: null }, { id: 9, parent_id: 5 }, { id: 7, parent_id: 5 }]);
		expect(shape(rows)).toEqual([[5, 0], [9, 1], [7, 1]]);
	});

	it("puts replies in the order listed, then the others, oldest first, and says at which level each is", () => {
		// 2, 3, 4, and 5 reply to 1, and 6 replies to 3. 9, which is listed, replies to something else by now.
		const rows = nest(notes([null, 1, 1, 1, 1, 3]), [{ parent_id: 1, child_ids: [4, 9, 3], skipped_levels: [2, 1, 0] }]);
		expect(rows.map((r) => [r.note.id, r.depth, r.level])).toEqual([[1, 0, 0], [4, 1, 3], [3, 1, 1], [6, 2, 2], [2, 1, 1], [5, 1, 1]]);
	});

	it("leaves no note out, puts each under its parent, and keeps their order among replies to the same note", async () => {
		// Each note replies to a note not given (-1), nothing (0), or one with
		// a smaller id; given in any order, as a reply moved under a newer
		// note comes before it
		const thread = fc.array(fc.integer({ min: -1, max: 60 }), { maxLength: 60 })
			.map((picks) => notes(picks.map((p, i) => p < 0 ? 1000 : p === 0 || i === 0 ? null : (p - 1) % i + 1)))
			.chain((all) => fc.shuffledSubarray(all, { minLength: all.length }));
		await fc.assert(fc.property(thread, (given) => {
			const rows = nest(given);
			expect(rows.map((r) => r.note).toSorted((a, b) => a.id - b.id)).toEqual(given.toSorted((a, b) => a.id - b.id));
			for (const parent of new Set(given.map((n) => n.parent_id))) {
				expect(rows.map((r) => r.note).filter((n) => n.parent_id === parent)).toEqual(given.filter((n) => n.parent_id === parent));
			}
			for (const [i, { note, depth }] of rows.entries()) {
				// The nearest note above which is less deep is its parent, a level
				// up; a note whose parent isn't given has none
				const above = rows.slice(0, i).findLast((r) => r.depth < depth);
				expect(above?.note).toBe(given.find((n) => n.id === note.parent_id));
				expect(depth).toBe(above === undefined ? 0 : above.depth + 1);
			}
		}));
	});

	it("starts a tree at the first note in or below a circle of replies", () => {
		// 3 replies to 1, which with 2 replies to the other
		expect(shape(nest([{ id: 3, parent_id: 1 }, { id: 1, parent_id: 2 }, { id: 2, parent_id: 1 }]))).toEqual([[3, 0], [1, 0], [2, 1]]);
		expect(shape(nest([{ id: 1, parent_id: 2 }, { id: 2, parent_id: 1 }, { id: 3, parent_id: 1 }]))).toEqual([[1, 0], [2, 1], [3, 1]]);
	});
});
