// Model-output: Claude Opus 5.5

import { describe, expect, it } from "vitest";
import { insert_picked, picker_query } from "./picker.ts";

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
		expect(insert_picked(text, text.length, picker_query(text, text.length)!, "https://p.example/n/5")).toEqual({
			text: "first\nhttps://p.example/n/5\n", caret: 28,
		});
	});

	it("takes the rest of the word the caret is in as part of the query", () => {
		const text = "see [[tomatoes later";
		expect(insert_picked(text, 9, picker_query(text, 9)!, "U")).toEqual({ text: "see U later", caret: 5 });
		const quoted = "See ([[tomat).";
		expect(insert_picked(quoted, 12, picker_query(quoted, 12)!, "U").text).toBe("See (U).");
	});

	it("puts the URL inline otherwise, keeping what follows the caret", () => {
		const text = "see [[pgl and more";
		expect(insert_picked(text, 9, picker_query(text, 9)!, "https://p.example/n/5")).toEqual({
			text: "see https://p.example/n/5 and more", caret: 25,
		});
	});
});
