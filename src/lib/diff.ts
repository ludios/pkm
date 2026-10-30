// Model-output: Claude Opus 5.5

// What changed in a note's text from one revision to the next: the words
// added and removed, among enough of the rest to find them by.

import { getLogger } from "@logtape/logtape";
import { diffWordsWithSpace } from "diff";

const log = getLogger(["pkm", "diff"]);

/** How many unchanged lines to keep on each side of a change */
const CONTEXT_LINES = 2;

/** How long to look for the fewest changes, in ms, before calling it all replaced */
const TIMEOUT_MS = 250;

/** A run of a revision's text, or of what it no longer has */
export type DiffPart =
	| { kind: "same" | "added" | "removed"; text: string }
	/** Unchanged lines left out */
	| { kind: "skipped"; lines: number };

/**
 * @param text   unchanged text
 * @param before the change before it, or null at the start
 * @param after  whether a change comes after it, rather than the end
 * @returns `text`, leaving out its lines further than CONTEXT_LINES from a change, if there are two or more
 */
function shorten(text: string, before: string | null, after: boolean): DiffPart[] {
	// The first piece ends the line of the change before, unless that ended
	// its line; the last piece begins the line of the change after
	const pieces = text.split("\n");
	const head = before === null ? 0 : before.endsWith("\n") ? CONTEXT_LINES : CONTEXT_LINES + 1;
	const tail = after ? CONTEXT_LINES + 1 : 0;
	// What follows a line break which ends the text isn't a line
	const lines = pieces.length - head - tail - (!after && pieces.at(-1) === "" ? 1 : 0);
	if (lines < 2) {
		return [{ kind: "same", text }];
	}
	const parts: DiffPart[] = [];
	if (head > 0) {
		parts.push({ kind: "same", text: pieces.slice(0, head).join("\n") });
	}
	parts.push({ kind: "skipped", lines });
	if (tail > 0) {
		parts.push({ kind: "same", text: pieces.slice(-tail).join("\n") });
	}
	return parts;
}

/** @returns `text`, with ↵ before each line break if it's only whitespace, which would otherwise not show */
function show_breaks(text: string): string {
	return /^\s+$/.test(text) ? text.replaceAll("\n", "↵\n") : text;
}

/**
 * @param before an earlier revision's body
 * @param after  a later revision's body
 * @returns `after` in parts: what's as in `before`, what was added, and
 *          what was removed. Unchanged lines further than CONTEXT_LINES from
 *          a change are skipped, with the line breaks around them, so a
 *          skipped part shows as a line of its own. Just `after` when
 *          nothing changed.
 */
export function revision_diff(before: string, after: string): DiffPart[] {
	const changes = diffWordsWithSpace(before, after, { timeout: TIMEOUT_MS });
	if (changes === undefined) {
		log.warn("gave up looking for what changed between texts of {before} and {after} characters, after {ms} ms", {
			before: before.length, after: after.length, ms: TIMEOUT_MS,
		});
		return [{ kind: "removed", text: before }, { kind: "added", text: after }];
	}
	if (!changes.some((c) => c.added || c.removed)) {
		return [{ kind: "same", text: after }];
	}
	return changes.flatMap((change, i): DiffPart[] => {
		if (change.added || change.removed) {
			return [{ kind: change.added ? "added" : "removed", text: show_breaks(change.value) }];
		}
		// Changes and unchanged text alternate
		return shorten(change.value, changes[i - 1]?.value ?? null, i < changes.length - 1);
	});
}
