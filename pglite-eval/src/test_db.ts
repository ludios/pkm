// Model-output: Claude Opus 5.5

// Stands in for tests/test_db.ts when vitest.config.ts runs tests/ on PGlite.

import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import postgres from "postgres";
import { open_pglite, read_pkm_schema_sql } from "./node_db.ts";

// All of tests/test_db.ts but fresh_database and fresh_database_dir, which
// the ones below shadow
export * from "../../tests/test_db.ts";

/**
 * Shadows tests/test_db.ts's, which starts a PostgreSQL: a test which got
 * its database from it would pass on PostgreSQL, and seem to pass on PGlite.
 *
 * @throws always
 */
export function fresh_database_dir(): string {
	throw new Error("on PGlite, a test gets its database from fresh_database, not fresh_database_dir, which would start a PostgreSQL");
}

/**
 * Start a PGlite with the pkm schema and serve it on a Unix socket.
 *
 * @returns the socket's path, and a function which stops the server and
 *          closes the database
 */
async function serve_fresh_pglite(): Promise<{ socket_path: string; stop: () => Promise<void> }> {
	const db = await open_pglite("server");
	await db.exec(read_pkm_schema_sql("server"));

	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pglite-eval-"));
	const socket_path = path.join(dir, ".s.PGSQL.5432");
	// PGlite has one backend; the server multiplexes connections onto it,
	// keeping a connection's transaction to itself until it ends.
	const server = new PGLiteSocketServer({ db, path: socket_path, maxConnections: 10 });
	await server.start();
	return {
		socket_path,
		stop: async () => {
			await server.stop();
			await db.close();
			fs.rmSync(dir, { recursive: true });
		},
	};
}

/**
 * Like tests/test_db.ts's `fresh_database`, but backed by a PGlite in this
 * process. Every connection shares PGlite's one session, so a session-level
 * SET on one connection applies to all of them.
 *
 * @returns a postgres.js pool for the new database; `end()` it when done
 */
export function fresh_database(): postgres.Sql {
	const serving = serve_fresh_pglite();
	// A failure to start reaches the tests through the socket and end(), but
	// those may come later than Node's check for unhandled rejections
	serving.catch(() => {});
	const sql = postgres({
		// postgres.js 4's SocketLike type refuses a net.Socket, because the
		// first overload of net.Socket's end() takes a callback, not data
		socket:   async () => net.connect((await serving).socket_path) as postgres.SocketLike,
		onnotice: () => {},
	});
	const end = sql.end;
	sql.end = async (options) => {
		await end(options);
		await (await serving).stop();
	};
	return sql;
}
