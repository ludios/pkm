// Model-output: Claude Opus 5.5

import { fail, redirect } from "@sveltejs/kit";
import { session_kit } from "#lib/server/app.ts";
import { local_path } from "#lib/local_path.ts";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = ({ locals, url }) => {
	if (locals.session !== null) {
		redirect(303, local_path(url.searchParams.get("next")));
	}
};

export const actions: Actions = {
	default: async (event) => {
		// cookied reads the form itself; this copy of it is for the username, to show it again
		const username = (await event.request.clone().formData()).get("username");
		const result = await session_kit().make_login_action(() => event.locals.session !== null)(event);
		if ("success" in result || result.error === "already logged in") {
			redirect(303, local_path(event.url.searchParams.get("next")));
		}
		const error = result.error === "empty username" || result.error === "empty password"
			? "Give a username and a password."
			: "That username and password don't match.";
		return fail(400, { username: typeof username === "string" ? username : "", error });
	},
};
