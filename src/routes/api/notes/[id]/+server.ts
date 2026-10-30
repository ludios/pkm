// Model-output: Claude Opus 5.5

import { error, json } from "@sveltejs/kit";
import { api_error, db, origins_for, owner_id } from "#lib/server/app.ts";
import { delete_note, edit_note, find_related, move_note } from "#lib/server/notes.ts";
import type { RequestHandler } from "./$types";

/** @throws a 404 unless `param` is a note's id */
function note_id(param: string): number {
	if (!/^[1-9]\d{0,8}$/.test(param)) {
		error(404, "no such note");
	}
	return Number(param);
}

/**
 * Edit a note: { body, expected_revision } replaces its body, and
 * { parent_id } moves it (null: out of its thread). Answers with { note, related }.
 */
export const PATCH: RequestHandler = async ({ params, request, url, locals }) => {
	const id = note_id(params.id);
	const owner = owner_id(locals);
	const input = await request.json() as { body?: unknown; expected_revision?: unknown; parent_id?: unknown };
	try {
		let note;
		if (input.body !== undefined) {
			if (typeof input.body !== "string" || !Number.isSafeInteger(input.expected_revision)) {
				error(400, "body should be a string, with the expected_revision it was edited from");
			}
			note = await edit_note(db(), owner, id, { body: input.body, expected_revision: input.expected_revision as number, agent: null });
		} else if (input.parent_id !== undefined) {
			if (input.parent_id !== null && !Number.isSafeInteger(input.parent_id)) {
				error(400, "parent_id should be a note's id, or null");
			}
			note = await move_note(db(), owner, id, input.parent_id as number | null);
		} else {
			error(400, "send body and expected_revision, or parent_id");
		}
		return json({ note, related: await find_related(db(), owner, [note], origins_for(url)) });
	} catch (e) {
		return api_error(e);
	}
};

/** Delete a note; its replies move up to its parent. Answers with { moved }. */
export const DELETE: RequestHandler = async ({ params, locals }) => {
	try {
		return json({ moved: await delete_note(db(), owner_id(locals), note_id(params.id)) });
	} catch (e) {
		return api_error(e);
	}
};
