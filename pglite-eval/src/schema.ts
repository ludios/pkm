// Model-output: Claude Opus 5.5

/**
 * Reads a file from schema/.
 *
 * @param name path relative to schema/, e.g. "notes.sql"
 * @returns the file's contents
 */
export type ReadSchemaFile = (name: string) => string;

/**
 * Turn a psql script into SQL which PGlite's `exec` can run: inline each
 * `\ir` and drop `\set ON_ERROR_STOP on`, which `exec` does anyway because
 * PostgreSQL abandons the rest of a multi-statement query at its first error.
 *
 * @param read reads a file from schema/
 * @param name path of the script relative to schema/
 * @returns the script with each `\ir` replaced by the included script
 */
export function expand_psql(read: ReadSchemaFile, name: string): string {
	const dir = name.slice(0, name.lastIndexOf("/") + 1);
	const lines = read(name).split("\n").map((line) => {
		if (!line.startsWith("\\")) {
			return line;
		}
		const include = /^\\ir (\S+)$/.exec(line);
		if (include) {
			return expand_psql(read, dir + include[1]);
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
 * @returns SQL which creates the extensions and then the pkm schema, as
 *          tests/test_db.ts does with psql, and leaves the session's
 *          search_path at its default. Unlike psql, `exec` runs it all in one
 *          transaction, so it can't include statements such as CREATE INDEX
 *          CONCURRENTLY.
 */
export function pkm_schema_sql(read: ReadSchemaFile): string {
	return [
		expand_psql(read, "extensions.sql"),
		expand_psql(read, "schema.sql"),
		"RESET search_path;",
	].join("\n");
}
