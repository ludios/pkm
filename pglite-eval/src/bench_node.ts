// Model-output: Claude Opus 5.5

// Times PGlite with a client's pkm database in Node: starting, creating the
// schema, the workload, and starting again from a dump or a data directory.
//
// Usage: node src/bench_node.ts [note count, default 5000]

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { open_pglite, read_pkm_schema_sql } from "./node_db.ts";
import { check_workload, parse_note_count, round_ms, run_workload, Timings } from "./workload.ts";

/**
 * @param bytes a size
 * @returns the size in MB, for labels
 */
function mb(bytes: number): string {
	return `${(bytes / 1e6).toFixed(1)} MB`;
}

/**
 * @param dir a directory
 * @returns the total size of the files under it, in bytes
 */
function dir_bytes(dir: string): number {
	let total = 0;
	for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
		if (entry.isFile()) {
			total += fs.statSync(path.join(entry.parentPath, entry.name)).size;
		}
	}
	return total;
}

async function main(): Promise<void> {
	const note_count = parse_note_count(process.argv[2]);
	const timings = new Timings();

	const db = await timings.time("start in memory: compile the backend, run initdb", () => open_pglite("client"));
	await (await timings.time("start in memory again: run initdb", () => open_pglite("client"))).close();
	await timings.time("create the extensions and pkm schema", () => db.exec(read_pkm_schema_sql("client")));
	await timings.time((dump) => `dump the empty pkm database: ${mb(dump.size)} tarball`, () => db.dumpDataDir("gzip"));

	await run_workload(db, note_count, timings);
	const dump = await timings.time((dump) => `dump the database: ${mb(dump.size)} tarball`, () => db.dumpDataDir("gzip"));
	await db.close();

	const restored = await timings.time("start in memory from that tarball", () => open_pglite("client", undefined, { loadDataDir: dump }));
	await check_workload(restored, note_count);
	await restored.close();

	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pglite-eval-"));
	await (await open_pglite("client", dir, { loadDataDir: dump })).close();
	const reopened = await timings.time(`reopen it as a ${mb(dir_bytes(dir))} data directory`, () => open_pglite("client", dir));
	await timings.time("then check that it kept every note", () => check_workload(reopened, note_count));
	await reopened.close();
	fs.rmSync(dir, { recursive: true });

	console.table(timings.steps.map(({ step, ms }) => ({ step, ms: round_ms(ms) })));
}

await main();
