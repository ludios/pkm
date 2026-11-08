import { A } from "ayy";
import postgres from "postgres";

/** postgres.js's OID for int8 */
const INT8 = 20;

/**
 * Open a pool of connections to the pkm database, as the libpq environment
 * (PGHOST, PGDATABASE, PGUSER, ...) describes it. Sessions use UTC, so the
 * timestamps which queries format as text all end in +00:00.
 *
 * Every statement is planned for its own values, rather than once for any
 * values after a few runs, as its best plan can depend on them: a search for
 * a rare word is quickest by an index which would be slow for a common one.
 * Planning takes a few microseconds a statement, or a tenth of a millisecond
 * for a search, and triggers' statements are planned too: inserting a reply
 * 25 deep, whose trigger looks up each of its ancestors, took 0.2 ms rather
 * than 0.07.
 *
 * Idle connections don't keep the process alive, so that a server can exit
 * by itself after it stops taking requests, without ending the pool. A
 * connection still keeps the process alive while it has a query in flight,
 * or while `sql.begin()` or `sql.reserve()` holds it.
 *
 * @param max      the most connections to open at once
 * @param onnotice what to do with the notices which the server sends, such
 *                 as auto_explain's plans; by default, nothing
 * @returns a pool; `end()` it to close its connections
 */
export function connect(max = 10, onnotice: (notice: postgres.Notice) => void = () => {}): postgres.Sql {
	return postgres({
		max,
		onnotice,
		unref_sockets: true,
		connection: { TimeZone: "UTC", plan_cache_mode: "force_custom_plan" },
		types: {
			// Ids of users and sessions are bigint, but below 1T, so they fit in a
			// number; so does any count.
			int8: {
				to:        INT8,
				from:      [INT8],
				serialize: (n: number) => String(n),
				parse:     (text: string) => {
					const n = Number(text);
					A(Number.isSafeInteger(n), text);
					return n;
				},
			},
		},
	});
}
