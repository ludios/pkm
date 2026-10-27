// Model-output: Claude Opus 5.5

// The browser benchmark, run in a worker because PGlite's OPFS storage needs
// one. Opens the database, creating the schema and running the workload if
// it is new, or else checking that it kept the workload, and reads the
// timeline.

import { PGlite } from "@electric-sql/pglite";
import { custom_wasm_url, pkm_extensions } from "../src/extensions.ts";
import { pkm_schema_sql } from "../src/schema.ts";
import { check_workload, newest_notes, run_workload, timed, type Timing } from "../src/workload.ts";

/** What main.ts asks for */
export type BenchRequest = {
	/** PGlite's dataDir, e.g. "idb://pkm" or "opfs-ahp://pkm" */
	data_dir: string;
	/** How many notes to write if the database is new */
	note_count: number;
	/** PGlite's relaxedDurability: whether to return query results before saving the changes */
	relaxed_durability: boolean;
};

/** What the worker answers */
export type BenchResponse = {
	timings: Timing[];
	/** Whether the database was new, so this visit created it */
	created: boolean;
	/** When the database was open with the schema, as performance.timeOrigin + performance.now() */
	ready_at: number;
} | { error: string };

const schema_files = import.meta.glob<string>("../../schema/*.sql", { query: "?raw", import: "default", eager: true });

/**
 * @param name a file in schema/
 * @returns its contents
 */
function read_schema_file(name: string): string {
	const sql = schema_files[`../../schema/${name}`];
	if (sql === undefined) {
		throw new Error(`schema/${name} was not bundled`);
	}
	return sql;
}

/**
 * @param request what to open and how, and how many notes to write if it is new
 * @returns how long each step took
 */
async function bench({ data_dir, note_count, relaxed_durability }: BenchRequest): Promise<BenchResponse> {
	const timings: Timing[] = [];
	const time = async <T>(step: string, fn: () => Promise<T>): Promise<T> => {
		const [result, ms] = await timed(fn);
		timings.push({ step, ms });
		return result;
	};

	const wasm = await time("fetch and compile the backend", () => WebAssembly.compileStreaming(fetch(custom_wasm_url)));
	const db = await time("open the database", () => PGlite.create(data_dir, {
		extensions: pkm_extensions,
		pgliteWasmModule: wasm,
		relaxedDurability: relaxed_durability,
	}));
	const { rows: [schema] } = await db.query<{ exists: boolean }>(`SELECT to_regnamespace('pkm') IS NOT NULL AS exists`);
	const created = !schema!.exists;
	if (created) {
		await time("create the extensions and pkm schema", () => db.exec(pkm_schema_sql(read_schema_file)));
	}
	const ready_at = performance.timeOrigin + performance.now();

	if (created) {
		timings.push(...await run_workload(db, note_count));
	} else {
		await check_workload(db, note_count);
	}
	await time("timeline: newest 50 notes", () => newest_notes(db));
	await time("close", () => db.close());
	return { timings, created, ready_at };
}

self.onmessage = async (event: MessageEvent<BenchRequest>) => {
	let response: BenchResponse;
	try {
		response = await bench(event.data);
	} catch (error) {
		response = { error: String(error) };
	}
	self.postMessage(response);
};
