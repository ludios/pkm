// Model-output: Claude Opus 5.5

// What the web app shares between requests: its database pool, and which
// origins its notes' URLs may have.

import { error, json } from "@sveltejs/kit";
import type postgres from "postgres";
import { connect } from "./db.ts";
import { EmptyNoteError, NoteNotFoundError, RevisionConflictError, ThreadCycleError } from "./notes.ts";
import { configured_origins } from "./origins.ts";

/** The cookie which carries a session's id and secret */
export const SESSION_COOKIE = "pkm_session";

let pool: postgres.Sql | null = null;

/** The app's pool, connected on first use, as the libpq environment says */
export function db(): postgres.Sql {
	pool ??= connect();
	return pool;
}

/** @returns the origins whose /n/<id> URLs are notes: PKM_ORIGINS's, and the request's own */
export function origins_for(url: URL): string[] {
	return [...new Set([...configured_origins(), url.origin])];
}

/** @returns the origin to make notes' URLs with: PKM_ORIGINS's first, or the request's own */
export function link_origin(url: URL): string {
	return configured_origins()[0] ?? url.origin;
}

/**
 * @returns whether `value` can be a note's id or revision: an integer from 1
 *          to below 1B, which the schema's CHECKs allow
 */
export function is_note_number(value: unknown): value is number {
	return Number.isSafeInteger(value) && (value as number) >= 1 && (value as number) < 1_000_000_000;
}

/**
 * @param param a route's [id]
 * @returns the id of the note it names
 * @throws a 404 unless it's a note's id
 */
export function note_id(param: string): number {
	if (!/^[1-9]\d{0,8}$/.test(param)) {
		error(404, "No such note");
	}
	return Number(param);
}

/** @returns the logged-in user's id; hooks.server.ts lets no one else reach a page or the API */
export function owner_id(locals: App.Locals): number {
	if (locals.user === null) {
		error(401, "not logged in");
	}
	return locals.user.id;
}

/**
 * @param e an error from notes.ts
 * @returns the response which tells the browser what went wrong, for the
 *          errors it can do something about
 * @throws anything else
 */
export function api_error(e: unknown): Response {
	if (e instanceof NoteNotFoundError) {
		return json({ error: e.message, note_id: e.note_id }, { status: 404 });
	}
	if (e instanceof RevisionConflictError) {
		return json({ error: e.message, current: e.current }, { status: 409 });
	}
	if (e instanceof ThreadCycleError || e instanceof EmptyNoteError) {
		return json({ error: e.message }, { status: 422 });
	}
	throw e;
}
