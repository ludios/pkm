// Model-output: Claude Opus 5.5

// What's typed into a composer, saved on every keystroke, so that a reload,
// a crash, or a closed tab loses nothing. One draft per composer: the new
// note's, each reply's, each edit's. Which keys have one is kept too, so
// that a closed composer can show it has a draft.

import { getLogger } from "@logtape/logtape";
import { SvelteSet } from "svelte/reactivity";

const log = getLogger(["pkm", "drafts"]);

const PREFIX = "pkm-draft:";

/**
 * The keys which have a draft, so that a page can show where they are; empty
 * until watch_drafts reads them from storage, after hydration
 */
const saved = new SvelteSet<string>();

/** @returns the browser's localStorage, or null during SSR or when it's unavailable */
function storage(): Storage | null {
	try {
		return typeof localStorage === "undefined" ? null : localStorage;
	} catch {
		return null;
	}
}

/** Note in `saved` whether `key` has a draft now */
function mark(key: string, has: boolean): void {
	if (has) {
		saved.add(key);
	} else {
		saved.delete(key);
	}
}

/** Read into `saved` the key of every draft in `s` */
function read_keys(s: Storage): void {
	saved.clear();
	for (let i = 0; i < s.length; i++) {
		const key = s.key(i);
		if (key?.startsWith(PREFIX)) {
			saved.add(key.slice(PREFIX.length));
		}
	}
}

/**
 * Read which keys have drafts, and keep up as other tabs save theirs; call
 * from the root layout's $effect
 * @returns a function which stops keeping up
 */
export function watch_drafts(): () => void {
	const s = storage();
	if (s === null) {
		return () => {};
	}
	read_keys(s);
	const onstorage = (event: StorageEvent) => {
		if (event.storageArea !== s) {
			return;
		}
		// A null key: storage was cleared
		if (event.key === null) {
			read_keys(s);
		} else if (event.key.startsWith(PREFIX)) {
			mark(event.key.slice(PREFIX.length), event.newValue !== null);
		}
	};
	addEventListener("storage", onstorage);
	return () => removeEventListener("storage", onstorage);
}

/** @returns whether `key` has a draft, once watch_drafts has read them */
export function has_draft(key: string): boolean {
	return saved.has(key);
}

/** @returns the keys which start with `prefix` and have drafts, once watch_drafts has read them */
export function draft_keys(prefix: string): string[] {
	return [...saved].filter((key) => key.startsWith(prefix));
}

/**
 * @param key e.g. "new", "reply:12", "edit:12@3" (an edit begun at revision 3)
 * @returns the saved text, or null if there is none
 */
export function load_draft(key: string): string | null {
	return storage()?.getItem(PREFIX + key) ?? null;
}

/**
 * Save `text` as the draft for `key`; an empty text removes it
 * @returns whether it was saved, which it isn't when storage is unavailable or full
 */
export function save_draft(key: string, text: string): boolean {
	const s = storage();
	if (s === null) {
		return false;
	}
	try {
		if (text === "") {
			s.removeItem(PREFIX + key);
		} else {
			s.setItem(PREFIX + key, text);
		}
		mark(key, text !== "");
		return true;
	} catch (error) {
		log.warn("could not save the draft {key}; it won't survive a reload: {error}", { key, error });
		return false;
	}
}

/** @returns two texts as one draft: the first, a blank line, and the second; either may be empty */
export function join_drafts(first: string, second: string): string {
	return first === "" || second === "" ? first + second : `${first}\n\n${second}`;
}

/**
 * Move the draft for `from` to `to`, unless `to` has one of its own; if it
 * can't be saved as `to`'s, it stays `from`'s
 */
export function move_draft(from: string, to: string): void {
	const text = load_draft(from);
	if (text !== null && load_draft(to) === null && save_draft(to, text)) {
		save_draft(from, "");
	}
}
