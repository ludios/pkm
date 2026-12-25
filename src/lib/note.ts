// A note as the server sends it to the browser and the CLI prints it.

import type { ChildOrder } from "./nest.ts";

export type Format = "text" | "markdown" | "html";

export const FORMATS: readonly Format[] = ["text", "markdown", "html"];

/** The most notes a page may hold */
export const MAX_PAGE = 200;

export interface Note {
	id:          number;
	/** When it was written, ISO 8601 with microseconds and +00:00 */
	birth_time:  string;
	/** The note it replies to, or null */
	parent_id:   number | null;
	revision:    number;
	format:      Format;
	body:        string;
	/** The agent which wrote this revision, or null for the owner */
	agent:       string | null;
	/** How many notes which aren't deleted reply to this one directly */
	reply_count: number;
	/** The URL of what the note was imported from: a tweet, a gist, or a gist's comment; null for a note written here, or whose import's record was deleted */
	source_url:  string | null;
}

/** A deleted note, which a thread shows only where it was, so that its replies stay under it */
export interface DeletedNote {
	id:         number;
	birth_time: string;
	parent_id:  number | null;
	deleted:    true;
}

/** A note's format and body as one change to them left it */
export interface Revision {
	revision:   number;
	/** When it was saved, ISO 8601 with microseconds and +00:00; an imported note's first revision was saved when it was imported */
	saved_time: string;
	format:     Format;
	body:       string;
	/** The agent which wrote it, or null for the owner */
	agent:      string | null;
}

/**
 * A place in a list of notes ordered by (birth_time, id): a list continues
 * after the note it names.
 */
export interface Cursor {
	birth_time: string;
	id:         number;
}

/**
 * Notes which a page refers to without listing them itself: the notes which
 * its notes reply to, and the ones they transclude, two deep.
 */
export interface Related {
	/** Notes by id. An id which a note refers to but which is missing here doesn't exist, or is deleted. */
	notes:       Record<number, Note>;
	/** The note which each imported tweet became, by tweet id; a tweet missing here wasn't imported */
	tweet_notes: Record<string, number>;
}

/** A page of notes: a timeline, search results, or a thread */
export interface NotesPage {
	notes:   Note[];
	related: Related;
	/** Where the next page starts, or null if this is the last */
	next:    Cursor | null;
}

/** A note's place in time, enough to put it in order */
export interface NoteTime {
	id:         number;
	birth_time: string;
}

/** @returns which of two notes comes first in a list of the oldest first */
export function oldest_first(a: NoteTime, b: NoteTime): number {
	return a.birth_time < b.birth_time ? -1 : a.birth_time > b.birth_time ? 1 : a.id - b.id;
}

/**
 * A thread, or for a long one, the part of it around one note, oldest first
 */
export interface ThreadPage extends NotesPage {
	/** The deleted notes in the part of the thread listed, which notes listed are below */
	deleted: DeletedNote[];
	/** The orders which an outline gave to replies to the notes listed, deleted ones included */
	orders:  ChildOrder[];
	/** The thread's oldest note, and its newest which isn't deleted */
	first:  NoteTime;
	end:    NoteTime;
	/** The note which every other note of the thread is below, deleted or not; an older note may have been moved under it */
	root_id:  number;
	/** The note which a note added to the thread replies to: the root, or if that's deleted, the oldest note which isn't */
	reply_to: number;
	/** How many of the thread's notes which aren't deleted come before the first one listed, and after the last */
	before: number;
	after:  number;
	/** Notes whose pages show the parts of the thread just before and after the ones listed; null at its ends */
	previous_id: number | null;
	next_id:     number | null;
}

/**
 * @returns the note's first line which has any text, without markdown's
 *          leading markers, cut to about `max` characters; a line which is
 *          only a URL counts only if the note has nothing else
 */
export function excerpt(body: string, max = 120): string {
	const lines = body.split("\n").map((l) => l.replace(/^\s*(?:[#>*+-]+|\d+\.)\s+/, "").trim()).filter((l) => l !== "");
	const line = lines.find((l) => !/^https?:\/\/\S+$/.test(l)) ?? lines[0] ?? "";
	if (line.length <= max) {
		return line;
	}
	return line.slice(0, max - 1).trimEnd() + "…";
}

/** @returns the path of the note's page */
export function note_path(id: number): string {
	return `/n/${id}`;
}

/** @returns the path of the page of the note's revisions */
export function revisions_path(id: number): string {
	return `/n/${id}/revisions`;
}
