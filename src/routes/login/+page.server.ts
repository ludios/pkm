// Model-output: Claude Opus 5.5

import { getLogger } from "@logtape/logtape";
import { fail, redirect } from "@sveltejs/kit";
import { A } from "ayy";
import type { LoginResult } from "cookied/lib/kit/session.js";
import { session_kit } from "#lib/server/app.ts";
import { local_path } from "#lib/local_path.ts";
import type { Actions, PageServerLoad } from "./$types";

const log = getLogger(["pkm", "login"]);

/** Each reason that cookied gives for a login that failed */
type LoginError = Extract<LoginResult, { error: unknown }>["error"];

/** What the login page answers for a login which failed */
interface Failure {
	status:       number;
	message:      string;
	/** Seconds to wait before trying again, when the login went unchecked */
	retry_after?: number;
}

/**
 * The answer for each reason but "already logged in", for which the login
 * page redirects to `next`, as for a login which worked. Keyed by
 * LoginError, so that a reason which cookied adds is a type error here
 * until it has an answer.
 */
const FAILURES: Record<Exclude<LoginError, "already logged in">, Failure> = {
	"empty username":                  { status: 400, message: "Give a username and a password." },
	"empty password":                  { status: 400, message: "Give a username and a password." },
	"incorrect username or password":  { status: 400, message: "That username and password don't match." },
	// Not 429: the server is busy with everyone's logins, not this client's
	"too many login attempts at once": { status: 503, message: "Too many logins are being tried at once. Try again in a moment.", retry_after: 1 },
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
		// Undefined only for a reason from a cookied newer than the one svelte-check saw
		const failure: Failure | undefined = FAILURES[result.error];
		A(failure, () => `no answer for cookied's ${JSON.stringify(result.error)}`);
		// Without the username field, which may hold a password typed into it; cookied names a user whose password was wrong
		log.info("a login failed: {reason}", { reason: result.error });
		if (failure.retry_after !== undefined) {
			event.setHeaders({ "retry-after": String(failure.retry_after) });
		}
		return fail(failure.status, { username: typeof username === "string" ? username : "", error: failure.message });
	},
};
