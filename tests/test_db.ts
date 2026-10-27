// Model-output: Claude Opus 5.5

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { A } from "ayy";
import postgres from "postgres";

const schema_dir = fileURLToPath(new URL("../schema/", import.meta.url));

/**
 * Start an ephemeral PostgreSQL with pg_tmp and load the schema into it.
 * The connection's search_path deliberately lacks `pkm`, like an arbitrary
 * client's, so functions and triggers which forget to schema-qualify fail.
 *
 * @returns a postgres.js pool for the new database; `end()` it when done
 */
export function fresh_database(): postgres.Sql {
	// e.g. "postgresql:///test?host=%2Ftmp%2Fephemeralpg.Xha6ii"
	const url = execFileSync("pg_tmp", { encoding: "utf8" }).trim();
	// stdio: "pipe" keeps psql's NOTICE chatter out of the test output; it is
	// still attached to the error which execFileSync throws on failure.
	execFileSync("psql", ["-X", url, "-v", "ON_ERROR_STOP=1", "-f", "extensions.sql", "-f", "schema.sql"], { cwd: schema_dir, stdio: "pipe" });

	// postgres.js ignores the `host` query parameter and would quietly
	// connect to localhost:5432 instead, so pass the socket's directory.
	const parsed = new URL(url);
	const socket_dir = parsed.searchParams.get("host");
	A(socket_dir, url);
	A.eq(parsed.pathname, "/test");
	return postgres({ host: socket_dir, database: "test", onnotice: () => {} });
}

/**
 * @param sql      pool from `fresh_database`
 * @param username a `pkm.username`, unique within the database
 * @returns the new user's id
 */
export async function insert_user(sql: postgres.Sql, username: string): Promise<number> {
	const [row] = await sql`
		INSERT INTO pkm.users (username, hashed_password)
		VALUES (${username}, 'not-a-real-hash')
		RETURNING id::int
	`;
	return row!["id"];
}

/**
 * @param sql      pool from `fresh_database`
 * @param owner_id a pkm.users id
 * @param body     the note's content, interpreted according to `format`
 * @param format   'text', 'markdown', or 'html'
 * @returns the new note's id; the note is at revision 1
 */
export async function insert_note(sql: postgres.Sql, owner_id: number, body: string, format = "text"): Promise<number> {
	const [row] = await sql`
		INSERT INTO pkm.notes (owner_id, format, body)
		VALUES (${owner_id}, ${format}, ${body})
		RETURNING id
	`;
	return row!["id"];
}

/**
 * Wait until some query in the database is waiting on a lock.
 *
 * @param sql pool from `fresh_database`, which must have a connection free
 */
export async function wait_until_blocked(sql: postgres.Sql): Promise<void> {
	for (let attempt = 0; ; attempt++) {
		A.lt(attempt, 200, "no query waited on a lock");
		const [blocked] = await sql`SELECT count(*)::int FROM pg_stat_activity WHERE wait_event_type = 'Lock'`;
		if (blocked!["count"] > 0) {
			return;
		}
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
}
