// Model-output: Claude Opus 5.5

import { fail, redirect } from "@sveltejs/kit";
import { db, SESSION_COOKIE } from "#lib/server/app.ts";
import { check_password, create_session, format_token } from "#lib/server/users.ts";
import type { Actions, PageServerLoad } from "./$types";

/** @returns `next` if it's a path on this site, or "/" */
function local_path(next: string | null): string {
	return next !== null && next.startsWith("/") && !next.startsWith("//") ? next : "/";
}

export const load: PageServerLoad = ({ locals, url }) => {
	if (locals.user !== null) {
		redirect(303, local_path(url.searchParams.get("next")));
	}
};

export const actions: Actions = {
	default: async ({ request, cookies, url }) => {
		const form = await request.formData();
		const username = form.get("username");
		const password = form.get("password");
		if (typeof username !== "string" || typeof password !== "string") {
			return fail(400, { username: "", error: "Give a username and a password." });
		}
		const user = username === "" || password === "" ? null : await check_password(db(), username, password);
		if (user === null) {
			return fail(400, { username, error: "That username and password don't match." });
		}
		const token = await create_session(db(), user.id, request.headers.get("user-agent") ?? "");
		cookies.set(SESSION_COOKIE, format_token(token), {
			path:     "/",
			httpOnly: true,
			sameSite: "lax",
			// Over plain HTTP, as on a tailnet, a Secure cookie would never come back
			secure:   url.protocol === "https:",
			maxAge:   400 * 24 * 60 * 60,
		});
		redirect(303, local_path(url.searchParams.get("next")));
	},
};
