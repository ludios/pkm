// Model-output: Claude Opus 5.5

import { describe, expect, it } from "vitest";
import { caret_in_query, insert_picked, picker_query } from "./picker.ts";

describe("picker_query", () => {
	it("finds the [[ the caret is in", () => {
		expect(picker_query("see [[pglite fs", 15)).toEqual({ start: 4, query: "pglite fs", line_start: false });
		expect(picker_query("a\n[[", 4)).toEqual({ start: 2, query: "", line_start: true });
	});

	it("ignores a closed one, one on an earlier line, and one too long ago", () => {
		expect(picker_query("[[x]] y", 7)).toBeNull();
		expect(picker_query("[[x\ny", 5)).toBeNull();
		expect(picker_query("[[" + "a".repeat(61), 63)).toBeNull();
	});
});

describe("insert_picked", () => {
	it("gives the URL its own line where the [[ started one", () => {
		const text = "first\n[[pgl";
		expect(insert_picked(text, picker_query(text, text.length)!, "https://p.example/n/5")).toEqual({
			text: "first\nhttps://p.example/n/5\n", caret: 28,
		});
	});

	it("replaces just the [[ and what was searched for, inline otherwise", () => {
		const text = "See ([[tomato soup).";
		expect(insert_picked(text, picker_query(text, 18)!, "U")).toEqual({ text: "See (U).", caret: 6 });
		const before_word = "see [[ab tomatoes, then";
		expect(insert_picked(before_word, picker_query(before_word, 8)!, "U")?.text).toBe("see U tomatoes, then");
	});

	it("does nothing once the text there has changed", () => {
		const picked = picker_query("see [[tom", 9)!;
		expect(insert_picked("see [[to", picked, "U")).toBeNull();
	});
});

describe("caret_in_query", () => {
	it("is true from just after the [[ to the end of the query", () => {
		const picked = picker_query("see [[tom", 9)!;
		expect([5, 6, 7, 9, 10].map((caret) => caret_in_query(caret, picked))).toEqual([false, true, true, true, false]);
	});
});
