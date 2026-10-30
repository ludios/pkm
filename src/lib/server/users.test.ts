// Model-output: Claude Opus 5.5

import { describe, expect, it } from "vitest";
import { DECOY_HASH, format_token, hash_password, parse_token } from "./users.ts";

/** @returns an encoded argon2 hash's algorithm and cost, without its salt and hash */
function cost(encoded: string): string {
	return encoded.split("$").slice(0, 4).join("$");
}

describe("DECOY_HASH", () => {
	it("costs what hash_password's hashes cost, so an unknown username takes as long", async () => {
		expect(cost(DECOY_HASH)).toBe(cost(await hash_password("x")));
	});
});

describe("session tokens", () => {
	it("round-trip, and only in their canonical form", () => {
		const token = { id: 42, secret: new Uint8Array(16).fill(7) };
		expect(parse_token(format_token(token))).toEqual(token);
		for (const value of ["42", "0.BwcHBwcHBwcHBwcHBwcHBw", "42.BwcHBwcHBwcHBwcHBwcHBx", "42.BwcHBwcHBwcHBwcHBwcH"]) {
			expect(parse_token(value)).toBeNull();
		}
	});
});
