import { error, redirect } from "@sveltejs/kit";
import { note_path } from "#lib/note.ts";
import { db, note_id, origins_for, owner_id } from "#lib/server/app.ts";
import { NoteNotFoundError, find_related, get_thread, quoted_by, shown_above } from "#lib/server/notes.ts";
import { OutlineTooLongError, get_outline } from "#lib/server/outline.ts";
import type { PageServerLoad } from "./$types";

/**
 * @param id      a note of the thread
 * @param outline whether to load the thread as an outline
 * @param origins origins whose /n/<id> URLs are notes
 * @returns the thread, or its outline, or the thread and why it can't be shown as an outline
 */
async function load_thread(owner: number, id: number, outline: boolean, origins: readonly string[]) {
	let outline_refusal: string | null = null;
	if (outline) {
		try {
			return { outline: await get_outline(db(), owner, id, origins), thread: null, outline_refusal };
		} catch (e) {
			if (!(e instanceof OutlineTooLongError)) {
				throw e;
			}
			outline_refusal = e.message;
		}
	}
	return { outline: null, thread: await get_thread(db(), owner, id, origins), outline_refusal };
}

/**
 * A note's thread, with ?thread=outline as an outline, and the notes which
 * quote it. A deleted note which its
 * thread no longer shows sends the page to the nearest note above it.
 */
export const load: PageServerLoad = async ({ params, url, locals }) => {
	const id = note_id(params.id);
	const owner = owner_id(locals);
	const origins = origins_for(url);
	try {
		const [shown, quoting] = await Promise.all([load_thread(owner, id, url.searchParams.get("thread") === "outline", origins), quoted_by(db(), owner, id, origins)]);
		return {
			id,
			...shown,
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
