// Model-output: Claude Opus 5.5

import { describe, expect, it } from "vitest";
import { local_path } from "./local_path.ts";

describe("local_path", () => {
	it("keeps a path on this site, with its query and fragment", () => {
		expect(local_path("/n/5?x=1#a")).toBe("/n/5?x=1#a");
		expect(local_path(null)).toBe("/");
	});

	it("sends anything which a browser would take to another site to /", () => {
		const nexts = ["//evil.com", "/\t/evil.com", "/\\evil.com", "/\\t/evil.com", "/.//evil.com", "/..//evil.com", "/%2e//evil.com", "https://evil.com/", "http://[", "javascript:alert(1)"];
		expect(Object.fromEntries(nexts.map((next) => [next, local_path(next)]))).toEqual(Object.fromEntries(nexts.map((next) => [next, "/"])));
	});
});
