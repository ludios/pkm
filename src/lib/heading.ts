// A note as an outline's entry: its first line is the heading, which can
// start with a TODO state, as in org-mode. See docs/outline.md.

import { excerpt, type Format } from "./note.ts";
import { escape_html, render_body, split_first_line, type RenderContext, type Segment } from "./render.ts";

export type TodoState = "TODO" | "DONE" | "CANCELED";

export const TODO_STATES: readonly TodoState[] = ["TODO", "DONE", "CANCELED"];

/** A heading's state, and the spaces after it */
const STATE = /^(TODO|DONE|CANCELED)(?!\S)[ \t]*/;

/** A note's body, shown as an entry */
export interface EntryParts {
	state:   TodoState | null;
	/** Inline HTML */
	heading: string;
	/** What folding the entry hides; empty if there's nothing but the heading */
	text:    Segment[];
}

/** Where a body has its TODO state, or would */
interface StatePlace {
	state: TodoState | null;
	/** Where the state starts in the body, or would; null if it would need a line of its own above the body */
	at:    number | null;
	/** Where what comes after the state starts */
	after: number;
	/** Whether the state is on a line of its own, with a blank line between it and the rest */
	alone: boolean;
}

function find_state(body: string, format: Format, ctx: RenderContext): StatePlace {
	const line = split_first_line(body, format, ctx);
	if (line === null) {
		return { state: null, at: null, after: 0, alone: false };
	}
	const match = STATE.exec(body.slice(line.at));
	if (match === null) {
		return { state: null, at: line.at, after: line.at, alone: false };
	}
	const after = line.at + match[0].length;
	const blank = /^\n[ \t]*\n(?=\s*\S)/.exec(body.slice(after));
	if (blank === null || body.slice(0, line.at).trim() !== "") {
		// Something else is on the line, or right below it, or nothing is, or the line is a # heading
		return { state: match[1] as TodoState, at: line.at, after, alone: false };
	}
	return { state: match[1] as TodoState, at: line.at, after: after + blank[0].length, alone: true };
}

/** @returns the state in the body's heading, or null if it has none */
export function todo_state(body: string, format: Format, ctx: RenderContext): TodoState | null {
	return find_state(body, format, ctx).state;
}

/**
 * @param state the state to put at the start of the body's heading, or null for none
 * @returns the body with that state; null if it has nothing but the state which would go
 */
export function with_todo_state(body: string, format: Format, ctx: RenderContext, state: TodoState | null): string | null {
	const place = find_state(body, format, ctx);
	if (place.state === state) {
		return body;
	}
	if (place.at === null) {
		// The first line can't have a word put into it, as in a list or a code block
		return `${state}\n\n${body}`;
	}
	const before = body.slice(0, place.at);
	if (state !== null) {
		const old = place.state?.length ?? 0;
		return `${before}${state}${old === 0 ? " " : ""}${body.slice(place.at + old)}`;
	}
	const after = body.slice(place.after);
	return after.trim() === "" ? null : before + after;
}

/** @returns the body, shown as an entry */
export function render_entry(body: string, format: Format, ctx: RenderContext): EntryParts {
	const { state, after, alone } = find_state(body, format, ctx);
	const shown = alone ? body.slice(after) : body;
	const line = split_first_line(shown, format, ctx, state === null || alone ? undefined : STATE);
	if (line === null) {
		return { state, heading: escape_html(excerpt(shown)), text: render_body(shown, format, ctx) };
	}
	return { state, heading: line.html, text: line.rest };
}
