// What the web app shares between requests: its database pool, cookied's
// session kit, and which origins its notes' URLs may have. The pool and the
// kit are made on first use, not at import: `vite build` imports the server
// modules without the environment that the server runs in.

import { error, json } from "@sveltejs/kit";
import type { Identifiers } from "cookied/lib/db/config.js";
import { type CookieOptions, SessionKit } from "cookied/lib/kit/session.js";
import type postgres from "postgres";
import { connect } from "./db.ts";
import { EmptyNoteError, NoteNotFoundError, RevisionConflictError, ThreadCycleError } from "./notes.ts";
import { configured_origins } from "./origins.ts";
import { OutlineConflictError, OutlineTooLongError } from "./outline.ts";

let pool: postgres.Sql | null = null;

/** The app's pool, connected on first use, as the libpq environment says */
export function db(): postgres.Sql {
	pool ??= connect();
	return pool;
}

/**
 * @returns the session cookie's name and path, and its Secure flag from
 *          SESSION_COOKIE_SECURE: 1 to have browsers send the cookie over
 *          HTTPS only, or 0 to let them send it over plain HTTP too
 */
function cookie_options(): CookieOptions {
	// Only "0" or "1": Boolean(Number("true")) would be false, silently
	const secure = process.env["SESSION_COOKIE_SECURE"];
	if (secure !== "0" && secure !== "1") {
		throw new Error(`SESSION_COOKIE_SECURE must be 0 or 1, not ${secure === undefined ? "unset" : JSON.stringify(secure)}`);
	}
	return { name: "pkm_session", path: "/", secure: secure === "1" };
}

/** Where cookied keeps the users and sessions: schema/users.sql and schema/sessions.sql */
export const SESSION_IDENTIFIERS: Identifiers = {
	users:         "pkm.users",
	sessions:      "pkm.sessions",
	sessions_view: "pkm.sessions_view",
	new_session:   "pkm.new_session",
};

let kit: SessionKit | null = null;

/** cookied's SvelteKit integration, made on first use: it finds the session of a request, logs in, and logs out */
export function session_kit(): SessionKit {
	kit ??= new SessionKit({ identifiers: SESSION_IDENTIFIERS, sql: db() }, cookie_options());
	return kit;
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
	if (locals.session === null) {
		error(401, "not logged in");
	}
	return locals.session.user_id;
}

/**
 * @param e an error from notes.ts or outline.ts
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
	if (e instanceof OutlineConflictError) {
		return json({ error: e.message }, { status: 409 });
	}
	if (e instanceof ThreadCycleError || e instanceof EmptyNoteError || e instanceof OutlineTooLongError) {
		return json({ error: e.message }, { status: 422 });
	}
	throw e;
}
