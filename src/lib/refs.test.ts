// Model-output: Claude Opus 5.5

import { describe, expect, it } from "vitest";
import { find_refs, parse_ref, parse_typed_note } from "./refs.ts";

const origins = ["https://pkm.example.org", "http://localhost:5173"];

describe("parse_ref", () => {
	it("recognizes a note's URL at one of the origins", () => {
		expect(parse_ref("https://pkm.example.org/n/42", origins)).toEqual({ kind: "note", id: 42 });
		expect(parse_ref("http://localhost:5173/n/7/", origins)).toEqual({ kind: "note", id: 7 });
		expect(parse_ref("https://elsewhere.example/n/42", origins)).toBeNull();
		expect(parse_ref("https://pkm.example.org/n/042", origins)).toBeNull();
		expect(parse_ref("https://pkm.example.org/n/42/edit", origins)).toBeNull();
	});

	it("recognizes a tweet's URL by its id, whatever the screen name", () => {
		for (const url of [
			"https://twitter.com/notegone/status/1207732523716902912",
			"https://x.com/old_name/status/1207732523716902912?s=20",
			"https://mobile.twitter.com/i/web/status/1207732523716902912",
			"https://x.com/i/status/1207732523716902912",
		]) {
			expect(parse_ref(url, origins)).toEqual({ kind: "tweet", id: "1207732523716902912" });
		}
		expect(parse_ref("https://x.com/old_name/status/1207732523716902912/photo/1", origins)).toBeNull();
		// Not a bigint, so not a tweet's id
		expect(parse_ref("https://x.com/a/status/9223372036854775808", origins)).toBeNull();
		expect(parse_ref("https://x.com/a/status/9223372036854775807", origins)).toEqual({ kind: "tweet", id: "9223372036854775807" });
	});

	it("rejects what isn't a URL", () => {
		expect(parse_ref("not a url", origins)).toBeNull();
	});
});

describe("parse_typed_note", () => {
	it("takes an id, #id, or a note's URL at any origin", () => {
		expect(["12", " #12 ", "https://elsewhere.example/n/12", "http://xclank:3000/n/12/"].map(parse_typed_note)).toEqual([12, 12, 12, 12]);
		expect(["", "0", "12a", "https://x.com/a/status/12", "/n/12"].map(parse_typed_note)).toEqual([null, null, null, null, null]);
	});
});

describe("find_refs", () => {
	it("finds each ref once, without trailing punctuation or markdown link syntax", () => {
		const body = "see https://pkm.example.org/n/1, [this](https://pkm.example.org/n/2) and https://pkm.example.org/n/1.\nhttps://x.com/a/status/9";
		expect(find_refs(body, origins)).toEqual([
			{ kind: "note", id: 1 },
			{ kind: "note", id: 2 },
			{ kind: "tweet", id: "9" },
		]);
	});
});
