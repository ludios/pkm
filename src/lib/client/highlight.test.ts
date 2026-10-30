// Model-output: Claude Opus 5.5

import { describe, expect, it } from "vitest";
import { terms_regex } from "./highlight.ts";

describe("terms_regex", () => {
	it("finds terms case-insensitively, at their places in the original text", () => {
		const text = "İstanbul has POSTGRES and postgresql";
		expect([...text.matchAll(terms_regex(["postgres", "has"])!)].map((m) => [m.index, m[0]])).toEqual([
			[9, "has"], [13, "POSTGRES"], [26, "postgres"],
		]);
	});

	it("prefers the longest term, and takes regex characters literally", () => {
		expect([..."a.b a.bc".matchAll(terms_regex(["a.b", "a.bc"])!)].map((m) => m[0])).toEqual(["a.b", "a.bc"]);
		expect(terms_regex([""])).toBeNull();
	});
});
