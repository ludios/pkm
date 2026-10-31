// Model-output: Claude Opus 5.5

import { describe, expect, it } from "vitest";
import { comment_body, gist_body, gist_id, type Gist } from "./gist.ts";

describe("gist_id", () => {
	it("takes a gist's URL, with or without its owner, or its id", () => {
		for (const text of [
			"https://gist.github.com/someone/c5e71df62248c6697fd8d2558181b258",
			"https://gist.github.com/c5e71df62248c6697fd8d2558181b258/",
			"https://gist.github.com/someone/c5e71df62248c6697fd8d2558181b258#gistcomment-1",
			"c5e71df62248c6697fd8d2558181b258",
		]) {
			expect(gist_id(text)).toBe("c5e71df62248c6697fd8d2558181b258");
		}
		expect(gist_id("https://gist.github.com/someone/220583")).toBe("220583");
		expect(gist_id("https://github.com/someone/c5e71df62248c6697fd8d2558181b258")).toBeNull();
	});
});

describe("gist_body", () => {
	it("has the description, markdown as itself, code fenced, and the URL last", () => {
		const gist: Gist = {
			id:          "abc0123456789abcdef0",
			html_url:    "https://gist.github.com/someone/abc0123456789abcdef0",
			description: "Work log",
			created_at:  "2023-03-23T23:54:43Z",
			owner:       { login: "someone" },
			files: {
				"log.md": { filename: "log.md", content: "Wherein I log.\n", raw_url: "" },
				"a.sh":   { filename: "a.sh", content: "echo ```\n", raw_url: "" },
			},
		};
		expect(gist_body(gist)).toBe("**Work log**\n\nWherein I log.\n\na.sh\n\n````\necho ```\n````\n\nhttps://gist.github.com/someone/abc0123456789abcdef0");
	});
});

describe("comment_body", () => {
	it("says who wrote a comment, unless it's the gist's owner", () => {
		expect(comment_body({ id: 1, created_at: "", body: "mine", user: { login: "someone" } }, "someone")).toBe("mine");
		expect(comment_body({ id: 2, created_at: "", body: "theirs", user: { login: "other" } }, "someone")).toBe("@other wrote:\n\ntheirs");
	});
});
