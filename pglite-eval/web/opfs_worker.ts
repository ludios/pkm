// Model-output: Claude Opus 5.5

// Times, per file, what PGlite's opfs-ahp storage asks of OPFS: creating
// files, opening and closing a sync access handle on each, and deleting
// them, in a directory of its own which it deletes afterwards.

import { round_ms, Timings } from "../src/workload.ts";

/** What opfs.ts asks for */
export type OpfsRequest = { file_count: number };

/** What the worker answers: each step's time per file */
export type OpfsResponse = { steps: { step: string; ms_per_file: number }[] } | { error: string };

/** The part of FileSystemSyncAccessHandle used here; only the webworker lib declares it */
type SyncAccessHandle = {
	write(buffer: BufferSource, options: { at: number }): number;
	flush(): void;
	close(): void;
};

/**
 * @param file a file in OPFS
 * @returns a new sync access handle on it
 */
function open_sync(file: FileSystemFileHandle): Promise<SyncAccessHandle> {
	return (file as unknown as { createSyncAccessHandle(): Promise<SyncAccessHandle> }).createSyncAccessHandle();
}

/** @param handles sync access handles to close, one at a time, as PGlite does */
function close_all(handles: SyncAccessHandle[]): void {
	for (const handle of handles) {
		handle.close();
	}
}

/**
 * @param dir        an empty directory in OPFS
 * @param file_count how many files to make
 * @param timings    where to record how long each step took
 */
async function run_steps(dir: FileSystemDirectoryHandle, file_count: number, timings: Timings): Promise<void> {
	const names = Array.from({ length: file_count }, (_, i) => `f${i}`);
	const files = await timings.time("create a file (all at once)", () => Promise.all(names.map((name) => dir.getFileHandle(name, { create: true }))));
	let handles = await timings.time("open a sync access handle (all at once)", () => Promise.all(files.map(open_sync)));
	await timings.time("write 8 KB and flush", async () => {
		for (const handle of handles) {
			handle.write(new Uint8Array(8192), { at: 0 });
			handle.flush();
		}
	});
	await timings.time("close", async () => close_all(handles));

	handles = await timings.time("open a sync access handle (one at a time)", async () => {
		const opened: SyncAccessHandle[] = [];
		for (const file of files) {
			opened.push(await open_sync(file));
		}
		return opened;
	});
	await timings.time("close, with no writes since opening", async () => close_all(handles));
	await timings.time("delete (one at a time)", async () => {
		for (const name of names) {
			await dir.removeEntry(name);
		}
	});
}

/**
 * @param request how many files to use
 * @returns each step's time per file
 */
async function bench({ file_count }: OpfsRequest): Promise<OpfsResponse> {
	const root = await navigator.storage.getDirectory();
	const dir_name = `opfs-bench-${Date.now()}`;
	const dir = await root.getDirectoryHandle(dir_name, { create: true });
	const timings = new Timings();
	try {
		await run_steps(dir, file_count, timings);
	} finally {
		await root.removeEntry(dir_name, { recursive: true });
	}
	return { steps: timings.steps.map(({ step, ms }) => ({ step, ms_per_file: round_ms(ms / file_count) })) };
}

self.onmessage = async (event: MessageEvent<OpfsRequest>) => {
	let response: OpfsResponse;
	try {
		response = await bench(event.data);
	} catch (error) {
		response = { error: String(error) };
	}
	self.postMessage(response);
};
