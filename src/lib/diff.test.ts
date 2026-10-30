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

	it("compares words in any script, and Chinese a character at a time", () => {
		expect(revision_diff("встреча во вторник", "встреча в четверг")).toEqual([
			{ kind: "same",    text: "встреча " },
			{ kind: "removed", text: "во" },
			{ kind: "added",   text: "в" },
			{ kind: "same",    text: " " },
			{ kind: "removed", text: "вторник" },
			{ kind: "added",   text: "четверг" },
		]);
		expect(revision_diff("我们明天见", "我们后天见")).toEqual([
			{ kind: "same",    text: "我们" },
			{ kind: "removed", text: "明" },
			{ kind: "added",   text: "后" },
			{ kind: "same",    text: "天见" },
		]);
	});

	it("keeps both texts whole when they have at most four lines", () => {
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
		expect(revision_diff("a\r\nb", "a\r\n\r\nb")).toContainEqual({ kind: "added", text: "↵\r\n" });
	});

	it("skips unchanged lines further than two from a change", () => {
		expect(revision_diff(lines(10), lines(10, 5))).toEqual([
			{ kind: "skipped", lines: 2 },
			{ kind: "same",    text: "\nL3\nL4\n" },
			{ kind: "removed", text: "L5" },
			{ kind: "added",   text: "X" },
			{ kind: "same",    text: "\nL6\nL7\n" },
			{ kind: "skipped", lines: 3 },
		]);
		// The end of a text which ends with a line break isn't a line
		expect(revision_diff(lines(9) + "\n", lines(9, 5) + "\n").at(-1)).toEqual({ kind: "skipped", lines: 2 });
	});

	it("keeps two lines on each side of a line added or removed", () => {
		const added = lines(12).replace("L5\n", "L5\nNEW\n");
		expect(revision_diff(lines(12), added)).toEqual([
			{ kind: "skipped", lines: 3 },
			{ kind: "same",    text: "\nL4\nL5\n" },
			{ kind: "added",   text: "NEW\n" },
			{ kind: "same",    text: "L6\nL7\n" },
			{ kind: "skipped", lines: 5 },
		]);
		expect(revision_diff(added, lines(12)).filter((p) => p.kind === "skipped")).toEqual([
			{ kind: "skipped", lines: 3 },
			{ kind: "skipped", lines: 5 },
		]);
	});

	it("skips unchanged lines between changes, but not just one", () => {
		expect(skipped_between(7)).toEqual([]);
		expect(skipped_between(8)).toEqual([{ kind: "skipped", lines: 2 }]);
	});

	it("is the later text when nothing but the format changed", () => {
		expect(revision_diff(lines(10), lines(10))).toEqual([{ kind: "same", text: lines(10) }]);
	});
});
