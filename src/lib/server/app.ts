// Model-output: Claude Opus 5.5

// What the web app shares between requests: its database pool, and which
// origins its notes' URLs may have.

import { error, json } from "@sveltejs/kit";
import type postgres from "postgres";
import { connect } from "./db.ts";
import { EmptyNoteError, NoteNotFoundError, RevisionConflictError, ThreadCycleError } from "./notes.ts";

/** The cookie which carries a session's id and secret */
export const SESSION_COOKIE = "pkm_session";

let pool: postgres.Sql | null = null;

/** The app's pool, connected on first use, as the libpq environment says */
export function db(): postgres.Sql {
	pool ??= connect();
	return pool;
}

/**
 * @returns the origins in PKM_ORIGINS, a comma-separated list such as
 *          "https://pkm.example.org,http://xclank:3000"
 * @throws if one isn't an origin
 */
function configured_origins(): string[] {
	const list = (process.env["PKM_ORIGINS"] ?? "").split(",").map((s) => s.trim()).filter((s) => s !== "");
	for (const origin of list) {
		if (new URL(origin).origin !== origin) {
			throw new Error(`PKM_ORIGINS has ${JSON.stringify(origin)}, which isn't an origin such as https://pkm.example.org`);
		}
	}
	return list;
}

/** @returns the origins whose /n/<id> URLs are notes: PKM_ORIGINS's, and the request's own */
export function origins_for(url: URL): string[] {
	return [...new Set([...configured_origins(), url.origin])];
}

/** @returns the origin to make notes' URLs with: PKM_ORIGINS's first, or the request's own */
export function link_origin(url: URL): string {
	return configured_origins()[0] ?? url.origin;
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
