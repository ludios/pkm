// Model-output: Claude Opus 5.5

import { fail, redirect } from "@sveltejs/kit";
import type { LoginResult } from "cookied/lib/kit/session.js";
import { session_kit } from "#lib/server/app.ts";
import { local_path } from "#lib/local_path.ts";
import type { Actions, PageServerLoad } from "./$types";

/** Each reason that cookied gives for a login that failed */
type LoginError = Extract<LoginResult, { error: unknown }>["error"];

/**
 * The status and message for each reason but "already logged in", which
 * goes on to the page instead. Keyed by LoginError, so that a reason which
 * cookied adds is a type error here until it has a message.
 */
const FAILURES: Record<Exclude<LoginError, "already logged in">, { status: number; message: string }> = {
	"empty username":                  { status: 400, message: "Give a username and a password." },
	"empty password":                  { status: 400, message: "Give a username and a password." },
	"incorrect username or password":  { status: 400, message: "That username and password don't match." },
	"too many login attempts at once": { status: 429, message: "Too many logins are being tried at once. Try again in a moment." },
};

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
		const { status, message } = FAILURES[result.error];
		return fail(status, { username: typeof username === "string" ? username : "", error: message });
	},
};
