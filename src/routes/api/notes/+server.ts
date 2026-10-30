// Model-output: Claude Opus 5.5

import { error, json } from "@sveltejs/kit";
import { FORMATS, type Cursor, type Format } from "#lib/note.ts";
import { api_error, db, origins_for, owner_id } from "#lib/server/app.ts";
import { MAX_PAGE, create_note, find_related, list_notes } from "#lib/server/notes.ts";
import { is_empty, parse_query } from "#lib/search_query.ts";
import type { RequestHandler } from "./$types";

/**
 * @param value "<birth_time>~<id>", as the browser got it from a page's `next`
 * @throws a 400 if it's malformed
 */
function parse_cursor(value: string | null): Cursor | null {
	if (value === null) {
		return null;
	}
	const match = /^(\d{4}-\d\d-\d\dT[\d:.]+\+00:00)~([1-9]\d{0,8})$/.exec(value);
	if (match === null) {
		error(400, "before should be <birth_time>~<id>");
	}
	return { birth_time: match[1]!, id: Number(match[2]) };
}

/** A page of the timeline, or of a search with ?q= */
export const GET: RequestHandler = async ({ url, locals }) => {
	const query = parse_query(url.searchParams.get("q") ?? "");
	const limit = Number(url.searchParams.get("limit") ?? 50);
	if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE) {
		error(400, `limit should be from 1 to ${MAX_PAGE}`);
	}
	return json(await list_notes(db(), owner_id(locals), {
		query:   is_empty(query) ? null : query,
		before:  parse_cursor(url.searchParams.get("before")),
		limit,
		origins: origins_for(url),
	}));
};

/** Post a note: { body, parent_id?, format? }. Answers with { note, related }. */
export const POST: RequestHandler = async ({ request, url, locals }) => {
	const input = await request.json() as { body?: unknown; parent_id?: unknown; format?: unknown };
	const format = input.format ?? "markdown";
	if (typeof input.body !== "string" || !FORMATS.includes(format as Format)) {
		error(400, "body should be a string, and format one of " + FORMATS.join(", "));
	}
	const parent_id = input.parent_id ?? null;
	if (parent_id !== null && !Number.isSafeInteger(parent_id)) {
		error(400, "parent_id should be a note's id");
	}
	const owner = owner_id(locals);
	try {
		const note = await create_note(db(), owner, { body: input.body, format: format as Format, parent_id: parent_id as number | null, agent: null });
		return json({ note, related: await find_related(db(), owner, [note], origins_for(url)) }, { status: 201 });
	} catch (e) {
		return api_error(e);
	}
};
