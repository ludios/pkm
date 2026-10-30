// Model-output: Claude Opus 5.5

import { error, json } from "@sveltejs/kit";
import { api_error, db, is_note_number, origins_for, owner_id } from "#lib/server/app.ts";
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
 * { parent_id } moves it (null: out of its thread). Answers with { note,
 * related }, which has the note's parent, and after a move, the one it left.
 */
export const PATCH: RequestHandler = async ({ params, request, url, locals }) => {
	const id = note_id(params.id);
	const owner = owner_id(locals);
	const input = await request.json() as { body?: unknown; expected_revision?: unknown; parent_id?: unknown };
	try {
		let note;
		let left: number | null = null;
		if (input.body !== undefined) {
			if (typeof input.body !== "string" || !is_note_number(input.expected_revision)) {
				error(400, "body should be a string, with the expected_revision it was edited from");
			}
			note = await edit_note(db(), owner, id, { body: input.body, expected_revision: input.expected_revision, agent: null });
		} else if (input.parent_id !== undefined) {
			if (input.parent_id !== null && !is_note_number(input.parent_id)) {
				error(400, "parent_id should be a note's id, or null");
			}
			const moved = await move_note(db(), owner, id, input.parent_id);
			note = moved.note;
			left = moved.previous_parent_id;
		} else {
			error(400, "send body and expected_revision, or parent_id");
		}
		return json({ note, related: await find_related(db(), owner, [note], origins_for(url), left === null ? [] : [left]) });
	} catch (e) {
		return api_error(e);
	}
};

/**
 * Delete a note; its replies move up to its parent. Answers with
 * { parent_id, related }: the parent, and the parent's copy, counting them.
 */
export const DELETE: RequestHandler = async ({ params, url, locals }) => {
	const id = note_id(params.id);
	const owner = owner_id(locals);
	try {
		const { parent_id } = await delete_note(db(), owner, id);
		return json({ parent_id, related: await find_related(db(), owner, [], origins_for(url), parent_id === null ? [] : [parent_id]) });
	} catch (e) {
		return api_error(e);
	}
};
