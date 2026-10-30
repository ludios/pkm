// Model-output: Claude Opus 5.5

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draft_keys, has_draft, join_drafts, load_draft, move_draft, save_draft, watch_drafts } from "./drafts.ts";

/** Enough of a localStorage for drafts, which throws on setItem when `full`, as over quota */
class FakeStorage {
	items = new Map<string, string>();
	full = false;

	get length(): number {
		return this.items.size;
	}

	key(index: number): string | null {
		return [...this.items.keys()][index] ?? null;
	}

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
/** Where watch_drafts listens, as the window */
let window_events: EventTarget;
let stop_watching: () => void;

beforeEach(() => {
	storage = new FakeStorage();
	window_events = new EventTarget();
	vi.stubGlobal("localStorage", storage);
	vi.stubGlobal("addEventListener", window_events.addEventListener.bind(window_events));
	vi.stubGlobal("removeEventListener", window_events.removeEventListener.bind(window_events));
	stop_watching = watch_drafts();
});

afterEach(() => {
	stop_watching();
	vi.unstubAllGlobals();
});

/** Tell watch_drafts that another tab changed `key` (null: cleared storage) */
function other_tab(key: string | null, value: string | null): void {
	if (key === null) {
		storage.items.clear();
	} else if (value === null) {
		storage.items.delete(key);
	} else {
		storage.items.set(key, value);
	}
	window_events.dispatchEvent(Object.assign(new Event("storage"), { key, newValue: value, storageArea: storage }));
}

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

describe("has_draft and draft_keys", () => {
	it("know which keys have drafts, as saved here", () => {
		save_draft("reply:1", "a reply");
		save_draft("edit:1@2", "an edit");
		save_draft("edit:12@1", "another");
		expect(has_draft("reply:1")).toBe(true);
		expect(draft_keys("edit:1@")).toEqual(["edit:1@2"]);
		save_draft("reply:1", "");
		expect(has_draft("reply:1")).toBe(false);
		// Not saved, so not known
		storage.full = true;
		save_draft("reply:2", "a reply");
		expect(has_draft("reply:2")).toBe(false);
	});

	it("know the drafts which were saved before, and only drafts", () => {
		stop_watching();
		storage.items.set("pkm-draft:reply:1", "a reply");
		storage.items.set("something-else", "not a draft");
		stop_watching = watch_drafts();
		expect(draft_keys("")).toEqual(["reply:1"]);
	});

	it("keep up with other tabs", () => {
		other_tab("pkm-draft:reply:1", "a reply");
		other_tab("pkm-draft:reply:2", "another");
		other_tab("unrelated", "x");
		expect(draft_keys("").toSorted()).toEqual(["reply:1", "reply:2"]);
		other_tab("pkm-draft:reply:1", null);
		expect(draft_keys("")).toEqual(["reply:2"]);
		other_tab(null, null);
		expect(draft_keys("")).toEqual([]);
	});

	it("stop keeping up once told to", () => {
		stop_watching();
		other_tab("pkm-draft:reply:1", "a reply");
		expect(has_draft("reply:1")).toBe(false);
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

describe("join_drafts", () => {
	it("puts a blank line between two texts, unless either is empty", () => {
		expect(join_drafts("sent", "typed since")).toBe("sent\n\ntyped since");
		expect(join_drafts("sent", "")).toBe("sent");
		expect(join_drafts("", "typed since")).toBe("typed since");
	});
});
