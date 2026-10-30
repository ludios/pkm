// Model-output: Claude Opus 5.5

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fc from "fast-check";
import { join_drafts, load_draft, move_draft, save_draft, unsent } from "./drafts.ts";

/** Enough of a localStorage for drafts, which throws on setItem when `full`, as over quota */
class FakeStorage {
	items = new Map<string, string>();
	full = false;

	getItem(key: string): string | null {
		return this.items.get(key) ?? null;
	}

	setItem(key: string, value: string): void {
		if (this.full) {
			throw new DOMException("the quota has been exceeded", "QuotaExceededError");
		}
		this.items.set(key, value);
	}

	removeItem(key: string): void {
		this.items.delete(key);
	}
}

let storage: FakeStorage;

beforeEach(() => {
	storage = new FakeStorage();
	vi.stubGlobal("localStorage", storage);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("save_draft", () => {
	it("says whether it saved", () => {
		expect(save_draft("new", "some text")).toBe(true);
		expect(load_draft("new")).toBe("some text");
		storage.full = true;
		expect(save_draft("new", "more text")).toBe(false);
		expect(load_draft("new")).toBe("some text");
		// Removing needs no room
		expect(save_draft("new", "")).toBe(true);
		expect(load_draft("new")).toBeNull();
	});
});

describe("move_draft", () => {
	it("moves a draft to a key which has none", () => {
		save_draft("thread:1", "half written");
		move_draft("thread:1", "thread:2");
		expect(load_draft("thread:1")).toBeNull();
		expect(load_draft("thread:2")).toBe("half written");
	});

	it("leaves both drafts when the new key has one", () => {
		save_draft("thread:1", "one");
		save_draft("thread:2", "two");
		move_draft("thread:1", "thread:2");
		expect(load_draft("thread:1")).toBe("one");
		expect(load_draft("thread:2")).toBe("two");
	});

	it("leaves the draft where it was when it can't be saved under the new key", () => {
		save_draft("thread:1", "half written");
		storage.full = true;
		move_draft("thread:1", "thread:2");
		expect(load_draft("thread:1")).toBe("half written");
		expect(load_draft("thread:2")).toBeNull();
	});
});

describe("join_drafts and unsent", () => {
	it("put a blank line between two texts, unless either is empty", () => {
		expect(join_drafts("sent", "typed since")).toBe("sent\n\ntyped since");
		expect(join_drafts("sent", "")).toBe("sent");
		expect(join_drafts("", "typed since")).toBe("typed since");
	});

	it("take back what was joined after a sent text", () => {
		fc.assert(fc.property(fc.string({ minLength: 1 }), fc.string(), (sent, typed) => {
			expect(unsent(join_drafts(sent, typed), sent)).toBe(typed);
		}));
	});

	it("leave a draft which doesn't start with the sent text", () => {
		expect(unsent("another tab's draft", "sent")).toBe("another tab's draft");
	});
});
