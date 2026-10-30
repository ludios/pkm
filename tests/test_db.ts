// Model-output: Claude Opus 5.5

import { execFileSync } from "node:child_process";
import { userInfo } from "node:os";
import { fileURLToPath } from "node:url";
import { A } from "ayy";
import postgres from "postgres";

const schema_dir = fileURLToPath(new URL("../schema/", import.meta.url));

/**
 * The libpq environment for a database from `fresh_database_dir`. It names
 * the user too, so that a PGUSER meant for another database, such as the
 * one scripts/dev-db.sh sets, doesn't apply: pg_tmp's only role is the
 * user who ran it.
 */
export function test_database_env(socket_dir: string): { PGHOST: string; PGPORT: string; PGDATABASE: string; PGUSER: string } {
	return { PGHOST: socket_dir, PGPORT: "5432", PGDATABASE: "test", PGUSER: userInfo().username };
}

/** @returns the process's environment without the libpq variables, which may be for another database */
export function env_without_pg(): Record<string, string | undefined> {
	return Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("PG")));
}

/**
 * Start an ephemeral PostgreSQL with pg_tmp and load the schema into it.
 *
 * @returns the directory of its Unix socket, for PGHOST; the database is
 *          named "test"
 */
export function fresh_database_dir(): string {
	// pg_tmp and psql would take PGUSER and the like, as scripts/dev-db.sh sets them, for their own
	const env = env_without_pg();
	// e.g. "postgresql:///test?host=%2Ftmp%2Fephemeralpg.Xha6ii"
	const url = execFileSync("pg_tmp", { encoding: "utf8", env }).trim();
	// stdio: "pipe" keeps psql's NOTICE chatter out of the test output; it is
	// still attached to the error which execFileSync throws on failure.
	execFileSync("psql", ["-X", url, "-v", "ON_ERROR_STOP=1", "-f", "extensions.sql", "-f", "schema.sql"], { cwd: schema_dir, stdio: "pipe", env });

	const parsed = new URL(url);
	const socket_dir = parsed.searchParams.get("host");
	A(socket_dir, url);
	A.eq(parsed.pathname, "/test");
	return socket_dir;
}

/**
 * Start an ephemeral PostgreSQL with pg_tmp and load the schema into it.
 * The connection's search_path deliberately lacks `pkm`, like an arbitrary
 * client's, so functions and triggers which forget to schema-qualify fail.
 *
 * @returns a postgres.js pool for the new database; `end()` it when done
 */
export function fresh_database(): postgres.Sql {
	// postgres.js ignores the `host` query parameter of a URL and would quietly
	// connect to localhost:5432 instead, so it gets the socket's directory.
	const env = test_database_env(fresh_database_dir());
	return postgres({ host: env.PGHOST, port: Number(env.PGPORT), database: env.PGDATABASE, username: env.PGUSER, onnotice: () => {} });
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
 * @param sql       pool from `fresh_database`
 * @param owner_id  a pkm.users id
 * @param body      the note's content, interpreted according to `format`
 * @param format    'text', 'markdown', or 'html'
 * @param parent_id the pkm.notes id of the note it replies to, or null
 * @returns the new note's id; the note is at revision 1
 */
export async function insert_note(sql: postgres.Sql, owner_id: number, body: string, format = "text", parent_id: number | null = null): Promise<number> {
	const [row] = await sql`
		INSERT INTO pkm.notes (owner_id, parent_id, format, body)
		VALUES (${owner_id}, ${parent_id}, ${format}, ${body})
		RETURNING id
	`;
	return row!["id"];
}
