// Model-output: Claude Opus 5.5

// Times PGlite with the pkm schema in Node: starting, creating the schema,
// the workload, and starting again from a dump or a data directory.
//
// Usage: node src/bench_node.ts [note count, default 5000]

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { A } from "ayy";
import { open_pglite, read_pkm_schema_sql } from "./node_db.ts";
import { run_workload, timed, type Timing } from "./workload.ts";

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
	const note_count = Number(process.argv[2] ?? 5000);
	A(Number.isInteger(note_count), `note count must be an integer, got ${process.argv[2]}`);
	const timings: Timing[] = [];
	const time = async <T>(step: (result: T) => string, fn: () => Promise<T>): Promise<T> => {
		const [result, ms] = await timed(fn);
		timings.push({ step: step(result), ms });
		return result;
	};

	const db = await time(() => "start in memory: compile the backend, run initdb", () => open_pglite());
	await (await time(() => "start in memory again: run initdb", () => open_pglite())).close();
	await time(() => "create the extensions and pkm schema", () => db.exec(read_pkm_schema_sql()));
	await time((dump) => `dump the empty pkm database: ${mb(dump.size)} tarball`, () => db.dumpDataDir("gzip"));

	timings.push(...await run_workload(db, note_count));
	const dump = await time((dump) => `dump the database: ${mb(dump.size)} tarball`, () => db.dumpDataDir("gzip"));
	await db.close();

	await (await time(() => "start in memory from that tarball", () => open_pglite(undefined, { loadDataDir: dump }))).close();

	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pglite-eval-"));
	await (await open_pglite(dir, { loadDataDir: dump })).close();
	const reopened = await time(() => `reopen it as a ${mb(dir_bytes(dir))} data directory`, () => open_pglite(dir));
	await time(() => "then count the notes", () => reopened.query(`SELECT count(*) FROM pkm.notes`));
	await reopened.close();
	fs.rmSync(dir, { recursive: true });

	console.table(timings.map(({ step, ms }) => ({ step, ms: Number(ms.toPrecision(2)) })));
}

await main();
