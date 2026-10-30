// Model-output: Claude Opus 5.5

import { redirect } from "@sveltejs/kit";
import { db, SESSION_COOKIE } from "#lib/server/app.ts";
import { delete_session } from "#lib/server/users.ts";
import type { Actions } from "./$types";

export const actions: Actions = {
	default: async ({ locals, cookies }) => {
		if (locals.user !== null) {
			await delete_session(db(), locals.user.session_id);
		}
		cookies.delete(SESSION_COOKIE, { path: "/" });
		redirect(303, "/login");
	},
};
