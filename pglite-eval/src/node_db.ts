// Model-output: Claude Opus 5.5

import fs from "node:fs";
import { PGlite, type PGliteOptions } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { client_extensions, custom_wasm_url } from "./extensions.ts";
import { pkm_schema_sql, type Side } from "./schema.ts";

const schema_dir = new URL("../../schema/", import.meta.url);

/** The extensions which schema/extensions.sql creates, and their dependencies */
const server_extensions = { ...client_extensions, pgcrypto };

/**
 * @param side whether to leave out what only the server needs
 * @returns SQL which creates the pkm schema, read from schema/
 */
export function read_pkm_schema_sql(side: Side): string {
	return pkm_schema_sql((name) => fs.readFileSync(new URL(name, schema_dir), "utf8"), side);
}

let custom_wasm: Promise<WebAssembly.Module> | undefined;

/**
 * @param side     which database's extensions to load
 * @param data_dir where PGlite keeps the database: a directory, or
 *                 undefined to keep it in memory
 * @param options  more options for `PGlite.create`
 * @returns a PGlite which can create the extensions which `side` needs
 */
export async function open_pglite(side: Side, data_dir?: string, options: PGliteOptions = {}): Promise<PGlite> {
	custom_wasm ??= WebAssembly.compile(fs.readFileSync(custom_wasm_url));
	return PGlite.create(data_dir, {
		...options,
		extensions: side === "server" ? server_extensions : client_extensions,
		pgliteWasmModule: await custom_wasm,
	});
}
