// Model-output: Claude Opus 5.5

import { error } from "@sveltejs/kit";
import { db, note_id, origins_for, owner_id } from "#lib/server/app.ts";
import { NoteNotFoundError, find_related, get_note, list_revisions } from "#lib/server/notes.ts";
import type { PageServerLoad } from "./$types";

/** A note, and its revisions, newest first, with the notes which they embed */
export const load: PageServerLoad = async ({ params, url, locals }) => {
	const id = note_id(params.id);
	const owner = owner_id(locals);
	try {
		const [note, revisions] = await Promise.all([get_note(db(), owner, id), list_revisions(db(), owner, id)]);
		const as_notes = revisions.map((revision) => ({ ...note, ...revision }));
		return {
			note,
			revisions: revisions.toReversed(),
			related:   await find_related(db(), owner, as_notes, origins_for(url)),
		};
	} catch (e) {
		if (e instanceof NoteNotFoundError) {
			error(404, "No such note");
		}
		throw e;
	}
};
