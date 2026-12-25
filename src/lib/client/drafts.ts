// What's typed into a composer, saved on every keystroke, so that a reload,
// a crash, or a closed tab loses nothing. One draft per composer: the new
// note's, each reply's, each edit's. Which keys have one is kept too, so
// that a closed composer can show it has a draft.

import { getLogger } from "@logtape/logtape";
import { A } from "ayy";
import { SvelteSet } from "svelte/reactivity";

const log = getLogger(["pkm", "drafts"]);

const PREFIX = "pkm-draft:";

/** @returns the browser's localStorage, or null during SSR or when it's unavailable */
function storage(): Storage | null {
	try {
		return typeof localStorage === "undefined" ? null : localStorage;
	} catch {
		return null;
	}
}

/** Which keys have drafts, so that a page can show where they are */
class SavedDrafts {
	/** The keys; empty until watch() reads them from storage, after hydration */
	#keys = new SvelteSet<string>();
	#watching = false;

	/** Note whether `key` has a draft now, as save_draft does */
	mark(key: string, has: boolean): void {
		if (has) {
			this.#keys.add(key);
		} else {
			this.#keys.delete(key);
		}
	}

	/** Read the key of every draft in `s` */
	#read(s: Storage): void {
		this.#keys.clear();
		for (let i = 0; i < s.length; i++) {
			const key = s.key(i);
			if (key?.startsWith(PREFIX)) {
				this.#keys.add(key.slice(PREFIX.length));
			}
		}
	}

	/**
	 * Read which keys have drafts, and keep up as other tabs save theirs,
	 * and again when the page comes back from the back-forward cache, which
	 * hears nothing meanwhile; call from the root layout's $effect
	 * @returns a function which stops keeping up
	 */
	watch(): () => void {
		A(!this.#watching, "drafts are being watched already");
		const s = storage();
		if (s === null) {
			return () => {};
		}
		this.#watching = true;
		this.#read(s);
		const onstorage = (event: StorageEvent) => {
			if (event.storageArea !== s) {
				return;
			}
			// A null key: storage was cleared
			if (event.key === null) {
				this.#read(s);
			} else if (event.key.startsWith(PREFIX)) {
				this.mark(event.key.slice(PREFIX.length), event.newValue !== null);
			}
		};
		const onpageshow = (event: PageTransitionEvent) => {
			if (event.persisted) {
				this.#read(s);
			}
		};
		addEventListener("storage", onstorage);
		addEventListener("pageshow", onpageshow);
		return () => {
			removeEventListener("storage", onstorage);
			removeEventListener("pageshow", onpageshow);
			this.#watching = false;
		};
	}

	/** @returns whether `key` has a draft, once watch() has read them */
	has(key: string): boolean {
		return this.#keys.has(key);
	}

	/** @returns the keys which start with `prefix` and have drafts, once watch() has read them */
	starting_with(prefix: string): string[] {
		return [...this.#keys].filter((key) => key.startsWith(prefix));
	}
}

export const saved_drafts = new SavedDrafts();

/**
 * @param key e.g. "new", "reply:12", "edit:12@3" (an edit begun at revision 3)
 * @returns the saved text, or null if there is none
 */
export function load_draft(key: string): string | null {
	return storage()?.getItem(PREFIX + key) ?? null;
}

/** @returns the keys which start with `prefix` and have drafts now, in alphabetical order, whether or not they're being watched */
export function draft_keys(prefix: string): string[] {
	const s = storage();
	const keys = s === null ? [] : Array.from({ length: s.length }, (_, i) => s.key(i)!);
	return keys.filter((key) => key.startsWith(PREFIX + prefix)).map((key) => key.slice(PREFIX.length)).toSorted();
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
		saved_drafts.mark(key, text !== "");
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
