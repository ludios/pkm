// Model-output: Claude Opus 5.5

import { describe, expect, it } from "vitest";
import { distinctive_words } from "./similar.ts";

describe("distinctive_words", () => {
	it("keeps the longest uncommon words, once each, lowercased", () => {
		expect(distinctive_words("Should PGlite with OPFS really be this slow in Firefox? pglite https://example.com/x")).toEqual([
			"firefox", "pglite", "opfs", "slow",
		]);
	});

	it("leaves out numbers, short words, URLs, and runs of punctuation", () => {
		expect(distinctive_words("in 2026 a big cat sat")).toEqual([]);
		expect(distinctive_words("quoting https://pkm.example.org/n/5\n--------\ntomatoes")).toEqual(["tomatoes", "quoting"]);
	});
});
