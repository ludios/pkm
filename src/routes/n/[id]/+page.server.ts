// Model-output: Claude Opus 5.5

import { error, redirect } from "@sveltejs/kit";
import { note_path } from "#lib/note.ts";
import { db, note_id, origins_for, owner_id } from "#lib/server/app.ts";
import { NoteNotFoundError, find_related, get_thread, quoted_by, shown_above } from "#lib/server/notes.ts";
import type { PageServerLoad } from "./$types";

/**
 * A note's thread, and the notes which quote it. A deleted note which its
 * thread no longer shows sends the page to the nearest note above it.
 */
export const load: PageServerLoad = async ({ params, url, locals }) => {
	const id = note_id(params.id);
	const owner = owner_id(locals);
	const origins = origins_for(url);
	try {
		const [thread, quoting] = await Promise.all([get_thread(db(), owner, id, origins), quoted_by(db(), owner, id, origins)]);
		return {
			id,
			thread,
			quoting: { notes: quoting, related: await find_related(db(), owner, quoting, origins), next: null },
		};
	} catch (e) {
		if (e instanceof NoteNotFoundError) {
			const above = await shown_above(db(), owner, id);
			if (above !== null) {
				redirect(307, note_path(above) + url.search);
			}
			error(404, "No such note");
		}
		throw e;
	}
};
