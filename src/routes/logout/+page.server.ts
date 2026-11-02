// Model-output: Claude Opus 5.5

import { redirect } from "@sveltejs/kit";
import { session_kit } from "#lib/server/app.ts";
import type { Actions } from "./$types";

export const actions: Actions = {
	default: async (event) => {
		await session_kit().make_logout_action()(event);
		redirect(303, "/login");
	},
};
