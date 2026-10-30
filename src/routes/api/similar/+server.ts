// Model-output: Claude Opus 5.5

import { error, json } from "@sveltejs/kit";
import { db, owner_id } from "#lib/server/app.ts";
import { similar_notes } from "#lib/server/similar.ts";
import type { RequestHandler } from "./$types";

/** Notes like a draft: { text } answers { similar } */
export const POST: RequestHandler = async ({ request, locals }) => {
	const input = await request.json() as { text?: unknown };
	if (typeof input.text !== "string") {
		error(400, "text should be a string");
	}
	return json({ similar: await similar_notes(db(), owner_id(locals), input.text.slice(0, 4000)) });
};
