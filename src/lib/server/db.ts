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
 * @param max the most connections to open at once
 * @returns a pool; `end()` it when done
 */
export function connect(max = 10): postgres.Sql {
	return postgres({
		max,
		onnotice: () => {},
		connection: { TimeZone: "UTC" },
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
