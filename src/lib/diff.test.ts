// Model-output: Claude Opus 5.5

import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { revision_diff, type DiffPart } from "./diff.ts";

/** @returns lines named L1 to L`count`, the one numbered `changed` replaced by X */
function lines(count: number, changed?: number): string {
	return Array.from({ length: count }, (_, i) => i + 1 === changed ? "X" : `L${i + 1}`).join("\n");
}

/** @returns the text which `parts` show from either revision, as `kinds` says */
function text_of(parts: DiffPart[], kinds: readonly string[]): string {
	return parts.map((p) => p.kind !== "skipped" && kinds.includes(p.kind) ? p.text.replaceAll("↵", "") : "").join("");
}

/** @returns what's skipped when the first and last of `count` lines change */
function skipped_between(count: number): DiffPart[] {
	return revision_diff(lines(count), lines(count, 1).replace(`L${count}`, "X")).filter((p) => p.kind === "skipped");
}

describe("revision_diff", () => {
	it("marks the words added and removed", () => {
		expect(revision_diff("The meeting moved to Tuesday.", "The meeting moved to Thursday.")).toEqual([
			{ kind: "same",    text: "The meeting moved to " },
			{ kind: "removed", text: "Tuesday" },
			{ kind: "added",   text: "Thursday" },
			{ kind: "same",    text: "." },
		]);
	});

	it("keeps both texts whole when they have at most three lines", () => {
		const text = fc.stringMatching(/^[ab \n]{0,12}$/).filter((t) => t.split("\n").length <= 4);
		fc.assert(fc.property(text, text, (before, after) => {
			const parts = revision_diff(before, after);
			expect(text_of(parts, ["same", "added"])).toBe(after);
			expect(text_of(parts, ["same", "removed"])).toBe(before);
		}));
	});

	it("shows a change of nothing but line breaks as ↵", () => {
		expect(revision_diff("a\nb", "a\n\nb")).toContainEqual({ kind: "added", text: "↵\n" });
		expect(revision_diff("a b", "a\nb")).toContainEqual({ kind: "removed", text: " " });
	});

	it("skips unchanged lines further than two from a change", () => {
		expect(revision_diff(lines(10), lines(10, 5))).toEqual([
			{ kind: "skipped", lines: 2 },
			{ kind: "same",    text: "L3\nL4\n" },
			{ kind: "removed", text: "L5" },
			{ kind: "added",   text: "X" },
			{ kind: "same",    text: "\nL6\nL7" },
			{ kind: "skipped", lines: 3 },
		]);
		// The end of a text which ends with a line break isn't a line
		expect(revision_diff(lines(9) + "\n", lines(9, 5) + "\n").at(-1)).toEqual({ kind: "skipped", lines: 2 });
	});

	it("skips unchanged lines between changes, but not just one", () => {
		expect(skipped_between(7)).toEqual([]);
		expect(skipped_between(8)).toEqual([{ kind: "skipped", lines: 2 }]);
	});

	it("is the later text when nothing but the format changed", () => {
		expect(revision_diff(lines(10), lines(10))).toEqual([{ kind: "same", text: lines(10) }]);
	});
});
