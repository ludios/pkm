// Model-output: Claude Opus 5.5

// What's typed into a composer, saved on every keystroke, so that a reload,
// a crash, or a closed tab loses nothing. One draft per composer: the new
// note's, each reply's, each edit's.

import { getLogger } from "@logtape/logtape";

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

/**
 * @param key e.g. "new", "reply:12", "edit:12"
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
	try {
		if (text === "") {
			s?.removeItem(PREFIX + key);
		} else {
			s?.setItem(PREFIX + key, text);
		}
		return s !== null;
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
 * @param draft a draft which may start with `sent`, as join_drafts put it there
 * @param sent the text of a note posted from the draft
 * @returns the rest of the draft, or all of it if it doesn't start with `sent`
 */
export function unsent(draft: string, sent: string): string {
	if (!draft.startsWith(sent)) {
		return draft;
	}
	const rest = draft.slice(sent.length);
	return rest.startsWith("\n\n") ? rest.slice(2) : rest;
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
