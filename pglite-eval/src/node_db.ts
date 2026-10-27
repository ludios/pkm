// Model-output: Claude Opus 5.5

import fs from "node:fs";
import { PGlite, type PGliteOptions } from "@electric-sql/pglite";
import { custom_wasm_url, pkm_extensions } from "./extensions.ts";
import { pkm_schema_sql } from "./schema.ts";

const schema_dir = new URL("../../schema/", import.meta.url);

/** @returns SQL which creates the pkm schema, read from schema/ */
export function read_pkm_schema_sql(): string {
	return pkm_schema_sql((name) => fs.readFileSync(new URL(name, schema_dir), "utf8"));
}

let custom_wasm: Promise<WebAssembly.Module> | undefined;

/**
 * @param data_dir where PGlite keeps the database: a directory, or
 *                 undefined to keep it in memory
 * @param options  more options for `PGlite.create`
 * @returns a PGlite which can create the extensions which pkm needs
 */
export async function open_pglite(data_dir?: string, options: PGliteOptions = {}): Promise<PGlite> {
	custom_wasm ??= WebAssembly.compile(fs.readFileSync(custom_wasm_url));
	return PGlite.create(data_dir, {
		...options,
		extensions: pkm_extensions,
		pgliteWasmModule: await custom_wasm,
	});
}
