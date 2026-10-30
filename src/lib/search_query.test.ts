// Model-output: Claude Opus 5.5

import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { is_empty, like_pattern, matches, parse_query } from "./search_query.ts";

describe("parse_query", () => {
	it("splits words, keeps quoted phrases, and excludes with -", () => {
		expect(parse_query(`foo::bar "two words" -skip -"not this" --verbose`)).toEqual({
			include: ["foo::bar", "two words"],
			exclude: ["skip", "not this", "-verbose"],
		});
	});

	it("takes a phrase whose closing quote isn't typed yet", () => {
		expect(parse_query(`"half typed`)).toEqual({ include: ["half typed"], exclude: [] });
	});

	it("ignores a lone - and empty quotes", () => {
		expect(parse_query(`a - "" -""`)).toEqual({ include: ["a"], exclude: [] });
		expect(is_empty(parse_query("  -  "))).toBe(true);
	});

	it("never yields an empty term, nor one with a space unless quoted", () => {
		fc.assert(fc.property(fc.string(), (text) => {
			const query = parse_query(text);
			const bad = [...query.include, ...query.exclude].filter((term) => term === "" || (/\s/.test(term) && !text.includes(`"${term}`)));
			expect(bad).toEqual([]);
		}));
	});
});

describe("matches", () => {
	it("needs every included term and no excluded one, ignoring case", () => {
		const query = parse_query(`Postgres "two words" -mysql`);
		expect(matches(query, "postgres has TWO WORDS")).toBe(true);
		expect(matches(query, "postgres has two words and MySQL")).toBe(false);
		expect(matches(query, "postgres alone")).toBe(false);
	});
});

describe("like_pattern", () => {
	it("escapes LIKE's special characters", () => {
		expect(like_pattern(String.raw`50%_a\b`)).toBe(String.raw`%50\%\_a\\b%`);
	});
});
