import { execFileSync } from "node:child_process";
import { userInfo } from "node:os";
import { fileURLToPath } from "node:url";
import { A } from "ayy";
import postgres from "postgres";

const schema_dir = fileURLToPath(new URL("../schema/", import.meta.url));

// The libpq environment may be for another database, as scripts/dev-db.sh's
// is; the tests' connections, pg_tmp, and the e2e dev server get their own.
for (const name of Object.keys(process.env).filter((n) => n.startsWith("PG"))) {
	delete process.env[name];
}

/**
 * The libpq environment for a database from `fresh_database_dir`. It names
 * the user too, so that a PGUSER meant for another database, such as the
 * one scripts/dev-db.sh sets, doesn't apply: pg_tmp's only role is the
 * user who ran it.
 */
export function test_database_env(socket_dir: string): { PGHOST: string; PGPORT: string; PGDATABASE: string; PGUSER: string } {
	return { PGHOST: socket_dir, PGPORT: "5432", PGDATABASE: "test", PGUSER: userInfo().username };
}


/**
 * Start an ephemeral PostgreSQL with pg_tmp and load the schema into it.
 *
 * @returns the directory of its Unix socket, for PGHOST; the database is
 *          named "test"
 */
export function fresh_database_dir(): string {
	// e.g. "postgresql:///test?host=%2Ftmp%2Fephemeralpg.Xha6ii"
	const url = execFileSync("pg_tmp", { encoding: "utf8" }).trim();
	// stdio: "pipe" keeps psql's NOTICE chatter out of the test output; it is
	// still attached to the error which execFileSync throws on failure.
	execFileSync("psql", ["-X", url, "-v", "ON_ERROR_STOP=1", "-f", "extensions.sql", "-f", "schema.sql"], { cwd: schema_dir, stdio: "pipe" });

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
	const env = test_database_env(fresh_database_dir());
	return postgres({ host: env.PGHOST, port: Number(env.PGPORT), database: env.PGDATABASE, username: env.PGUSER, onnotice: () => {} });
}

/**
 * For a user who never logs in: a PHC string which the CHECK on
 * pkm.users.hashed_password admits, and which no known password matches
 */
const NO_LOGIN_HASH = "$argon2id$v=19$m=8,t=1,p=1$AAAAAAAAAAA$AAAAAAAAAAA";

/**
 * @param sql      pool from `fresh_database`
 * @param username a `pkm.username`, unique within the database
 * @returns the new user's id
 */
export async function insert_user(sql: postgres.Sql, username: string): Promise<number> {
	const [row] = await sql`
		INSERT INTO pkm.users (username, hashed_password)
		VALUES (${username}, ${NO_LOGIN_HASH})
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
