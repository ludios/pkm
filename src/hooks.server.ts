import { configure, getConsoleSink } from "@logtape/logtape";
import { json, redirect } from "@sveltejs/kit";
import { type Handle, sequence, type ServerInit } from "@sveltejs/kit/hooks";
import { session_kit } from "#lib/server/app.ts";

// reset: in development, Vite evaluates this module again after each change to it
await configure({
	reset:   true,
	sinks:   { console: getConsoleSink() },
	loggers: [
		{ category: "pkm", lowestLevel: "info", sinks: ["console"] },
		{ category: "cookied", lowestLevel: "info", sinks: ["console"] },
		// cookied's lines with what a login form's username field held, before or
		// without finding a user it names: at times, a password typed into it.
		// The login page logs each failed login's reason instead.
		{ category: ["cookied", "form"], lowestLevel: null },
		// postgres.js: the pool's failed and lost connections, long waits for a
		// connection, and slow queries
		{ category: "postgres", lowestLevel: "info", sinks: ["console"] },
		{ category: ["logtape", "meta"], lowestLevel: "warning", sinks: ["console"] },
	],
});

/**
 * Make the session kit as the server starts, so that a server without a valid
 * SESSION_COOKIE_SECURE refuses to start, rather than answering each request
 * with a 500
 */
export const init: ServerInit = () => {
	session_kit();
};

/** Paths which someone not logged in may reach */
const PUBLIC_PATHS = new Set(["/login"]);

let parse_session: Handle | null = null;

/** Find the session which the request's cookie names, for event.locals.session */
const with_session: Handle = (input) => {
	input.event.locals.session = null;
	parse_session ??= session_kit().make_parse_session_cookie_hook(({ session, event }) => {
		event.locals.session = session;
	});
	return parse_session(input);
};

/**
 * Send anyone not logged in to /login, which brings them back here once they
 * are; tell the API's caller instead, with a 401
 */
const require_login: Handle = async ({ event, resolve }) => {
	if (event.locals.session === null && !PUBLIC_PATHS.has(event.url.pathname)) {
		if (event.url.pathname.startsWith("/api/")) {
			return json({ error: "not logged in" }, { status: 401 });
		}
		redirect(303, `/login?next=${encodeURIComponent(event.url.pathname + event.url.search)}`);
	}
	return await resolve(event);
};

export const handle = sequence(with_session, require_login);
