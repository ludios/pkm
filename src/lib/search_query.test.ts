// Model-output: Claude Opus 5.5

import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { is_empty, like_pattern, matches, parse_query } from "./search_query.ts";

describe("parse_query", () => {
	it("splits words, keeps quoted phrases, and excludes with -", () => {
		expect(parse_query(`foo::bar "two words" -skip -"not this" --verbose`)).toEqual({
			include: ["foo::bar", "two words"],
			exclude: ["skip", "not this", "-verbose"],
			from:    null,
			until:   null,
		});
	});

	it("takes a phrase whose closing quote isn't typed yet", () => {
		expect(parse_query(`"half typed`)).toMatchObject({ include: ["half typed"], exclude: [] });
	});

	it("ignores a lone - and empty quotes", () => {
		expect(parse_query(`a - "" -""`)).toMatchObject({ include: ["a"], exclude: [] });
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

describe("parse_query's dates", () => {
	it("takes before:, after:, and during: a year, a month, or a day, in UTC", () => {
		expect(parse_query("x before:2024")).toMatchObject({ include: ["x"], from: null, until: "2024-01-01" });
		expect(parse_query("after:2024")).toMatchObject({ from: "2025-01-01", until: null });
		expect(parse_query("after:2024-12")).toMatchObject({ from: "2025-01-01", until: null });
		expect(parse_query("during:2024-02-29")).toMatchObject({ from: "2024-02-29", until: "2024-03-01" });
		expect(parse_query("during:2022 before:2022-07")).toMatchObject({ from: "2022-01-01", until: "2022-07-01" });
	});

	it("takes the years 1 to 9999 as they are, but no end in the year 10000", () => {
		expect(parse_query("during:0001")).toMatchObject({ from: "0001-01-01", until: "0002-01-01" });
		expect(parse_query("before:9999")).toMatchObject({ include: [], from: null, until: "9999-01-01" });
		expect(parse_query("during:9999-06")).toMatchObject({ include: [], from: "9999-06-01", until: "9999-07-01" });
		expect(parse_query("during:9999 after:9999-12-31 before:0000")).toMatchObject({
			include: ["during:9999", "after:9999-12-31", "before:0000"], from: null, until: null,
		});
	});

	it("takes an impossible date, or a negated one, as a word", () => {
		expect(parse_query("during:2023-02-29 -after:2020")).toEqual({
			include: ["during:2023-02-29"], exclude: ["after:2020"], from: null, until: null,
		});
	});
});

function note(body: string, birth_time = "2024-06-01T00:00:00+00:00"): { body: string; birth_time: string } {
	return { body, birth_time };
}

describe("matches", () => {
	it("needs every included term, no excluded one, ignoring case, and the time", () => {
		const query = parse_query(`Postgres "two words" -mysql during:2024`);
		expect(matches(query, note("postgres has TWO WORDS"))).toBe(true);
		expect(matches(query, note("postgres has two words and MySQL"))).toBe(false);
		expect(matches(query, note("postgres alone"))).toBe(false);
		expect(matches(query, note("postgres has two words", "2025-01-01T00:00:00+00:00"))).toBe(false);
	});

	it("folds case as PostgreSQL's ILIKE does, one character for one", () => {
		expect(matches(parse_query("istanbul"), note("İstanbul"))).toBe(true);
	});
});

describe("like_pattern", () => {
	it("escapes LIKE's special characters", () => {
		expect(like_pattern(String.raw`50%_a\b`)).toBe(String.raw`%50\%\_a\\b%`);
	});
});
