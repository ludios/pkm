// Model-output: Claude Opus 5.5

import { error } from "@sveltejs/kit";
import { db, origins_for, owner_id } from "#lib/server/app.ts";
import { NoteNotFoundError, find_related, get_thread, quoted_by } from "#lib/server/notes.ts";
import type { PageServerLoad } from "./$types";

/** A note's thread, and the notes which quote it */
export const load: PageServerLoad = async ({ params, url, locals }) => {
	if (!/^[1-9]\d{0,8}$/.test(params.id)) {
		error(404, "No such note");
	}
	const id = Number(params.id);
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
			error(404, "No such note");
		}
		throw e;
	}
};
