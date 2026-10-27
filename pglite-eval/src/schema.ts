// Model-output: Claude Opus 5.5

/**
 * Reads a file from schema/.
 *
 * @param name path relative to schema/, e.g. "notes.sql"
 * @returns the file's contents
 */
export type ReadSchemaFile = (name: string) => string;

/** Which database to make: the server's, or a client's copy of a user's notes */
export type Side = "server" | "client";

/**
 * Lines of schema/ which only the server's database needs: the sessions of
 * logged-in browsers, and pgcrypto, which only sessions use, and which would
 * add 1.15 MB to what a client downloads.
 */
const server_only_lines = ["\\ir sessions.sql", "CREATE EXTENSION IF NOT EXISTS pgcrypto;"];

/**
 * Turn a psql script into SQL which PGlite's `exec` can run: inline each
 * `\ir` and drop `\set ON_ERROR_STOP on`, which `exec` does anyway because
 * PostgreSQL abandons the rest of a multi-statement query at its first error.
 *
 * @param read reads a file from schema/
 * @param name path of the script relative to schema/
 * @param omit says whether to leave a line out, before it is interpreted
 * @returns the script with each `\ir` replaced by the included script
 */
function expand_psql(read: ReadSchemaFile, name: string, omit: (line: string) => boolean): string {
	const dir = name.slice(0, name.lastIndexOf("/") + 1);
	const lines = read(name).split("\n").map((line) => {
		if (omit(line)) {
			return "";
		}
		if (!line.startsWith("\\")) {
			return line;
		}
		const include = /^\\ir (\S+)$/.exec(line);
		if (include) {
			return expand_psql(read, dir + include[1], omit);
		}
		if (line === "\\set ON_ERROR_STOP on") {
			return "";
		}
		throw new Error(`${name} has a psql meta-command which expand_psql does not support: ${line}`);
	});
	return lines.join("\n");
}

/**
 * @param read reads a file from schema/
 * @param side whether to leave out what only the server needs
 * @returns SQL which creates the extensions and then the pkm schema, and
 *          leaves the session's search_path at its default. For the server,
 *          that's the database which tests/test_db.ts makes with psql. Unlike
 *          psql, `exec` runs it all in one transaction, so it can't include
 *          statements such as CREATE INDEX CONCURRENTLY.
 */
export function pkm_schema_sql(read: ReadSchemaFile, side: Side): string {
	const omitted = new Set<string>();
	const omit = (line: string): boolean => {
		if (side === "client" && server_only_lines.includes(line)) {
			omitted.add(line);
			return true;
		}
		return false;
	};
	const sql = [
		expand_psql(read, "extensions.sql", omit),
		expand_psql(read, "schema.sql", omit),
		"RESET search_path;",
	].join("\n");
	if (side === "client") {
		for (const line of server_only_lines) {
			if (!omitted.has(line)) {
				throw new Error(`schema/ no longer has the line ${JSON.stringify(line)}; what should a client's database leave out now?`);
			}
		}
	}
	return sql;
}
