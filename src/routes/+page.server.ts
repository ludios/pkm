// Model-output: Claude Opus 5.5

import { db, origins_for, owner_id } from "#lib/server/app.ts";
import { list_notes } from "#lib/server/notes.ts";
import { is_empty, parse_query } from "#lib/search_query.ts";
import type { PageServerLoad } from "./$types";

/** The timeline, or with ?q= a search's results */
export const load: PageServerLoad = async ({ url, locals }) => {
	const q = url.searchParams.get("q") ?? "";
	const query = parse_query(q);
	return {
		q,
		page: await list_notes(db(), owner_id(locals), {
			query:   is_empty(query) ? null : query,
			before:  null,
			limit:   50,
			origins: origins_for(url),
		}),
	};
};
