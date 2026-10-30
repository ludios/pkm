// Model-output: Claude Opus 5.5

import { error } from "@sveltejs/kit";
import { revision_diff, type DiffPart } from "#lib/diff.ts";
import { db, note_id, origins_for, owner_id } from "#lib/server/app.ts";
import { NoteNotFoundError, find_related, get_note, list_revisions } from "#lib/server/notes.ts";
import type { PageServerLoad } from "./$types";

/**
 * A note, and its revisions, newest first, each as the note was then, with
 * what changed since the one before; and the notes which they embed. The
 * changes are found here, once, as the browser could find others: the
 * diff gives up after a while.
 */
export const load: PageServerLoad = async ({ params, url, locals }) => {
	const id = note_id(params.id);
	const owner = owner_id(locals);
	try {
		const [note, revisions] = await Promise.all([get_note(db(), owner, id), list_revisions(db(), owner, id)]);
		const shown = revisions.map((revision, i) => {
			const previous = revisions[i - 1];
			const changes: DiffPart[] = previous === undefined ? [{ kind: "same", text: revision.body }] : revision_diff(previous.body, revision.body);
			return Object.assign({}, note, revision, { changes });
		});
		return {
			note,
			revisions: shown.toReversed(),
			related:   await find_related(db(), owner, shown, origins_for(url)),
		};
	} catch (e) {
		if (e instanceof NoteNotFoundError) {
			error(404, "No such note");
		}
		throw e;
	}
};
