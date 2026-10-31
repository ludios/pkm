// Model-output: Claude Opus 5.5

import { A } from "ayy";
import postgres from "postgres";

/** postgres.js's OID for int8 */
const INT8 = 20;

/**
 * Open a pool of connections to the pkm database, as the libpq environment
 * (PGHOST, PGDATABASE, PGUSER, ...) describes it. Sessions use UTC, so the
 * timestamps which queries format as text all end in +00:00.
 *
 * Every statement is planned for its own values, rather than with a plan
 * cached for any values: how best to find a search's notes depends on its
 * terms. A common one is found soonest by reading the newest notes until
 * enough match, a rare one by notes_body_trgm_index. Planning costs a tenth
 * of a millisecond or so a statement.
 *
 * @param max      the most connections to open at once
 * @param onnotice what to do with the notices which the server sends, such
 *                 as auto_explain's plans; by default, nothing
 * @returns a pool; `end()` it when done
 */
export function connect(max = 10, onnotice: (notice: postgres.Notice) => void = () => {}): postgres.Sql {
	return postgres({
		max,
		onnotice,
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
