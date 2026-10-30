// Model-output: Claude Opus 5.5

import { configure, getConsoleSink } from "@logtape/logtape";
import { json, redirect } from "@sveltejs/kit";
import type { Handle } from "@sveltejs/kit/hooks";
import { db, SESSION_COOKIE } from "#lib/server/app.ts";
import { parse_token, session_user } from "#lib/server/users.ts";

// reset: in development, Vite evaluates this module again after each change to it
await configure({
	reset:   true,
	sinks:   { console: getConsoleSink() },
	loggers: [
		{ category: "pkm", lowestLevel: "info", sinks: ["console"] },
		{ category: ["logtape", "meta"], lowestLevel: "warning", sinks: ["console"] },
	],
});

/** Paths which someone not logged in may reach */
const PUBLIC_PATHS = new Set(["/login"]);

export const handle: Handle = async ({ event, resolve }) => {
	event.locals.user = null;
	const value = event.cookies.get(SESSION_COOKIE);
	if (value !== undefined) {
		const token = parse_token(value);
		const user  = token === null ? null : await session_user(db(), token);
		if (user === null || token === null) {
			event.cookies.delete(SESSION_COOKIE, { path: "/" });
		} else {
			event.locals.user = { ...user, session_id: token.id };
		}
	}

	if (event.locals.user === null && !PUBLIC_PATHS.has(event.url.pathname)) {
		if (event.url.pathname.startsWith("/api/")) {
			return json({ error: "not logged in" }, { status: 401 });
		}
		redirect(303, `/login?next=${encodeURIComponent(event.url.pathname + event.url.search)}`);
	}
	return await resolve(event);
};
