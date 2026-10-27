// Model-output: Claude Opus 5.5

// Times, per file, what PGlite's opfs-ahp storage asks of OPFS: creating
// files, opening and closing a sync access handle on each, and deleting
// them, in a directory of its own which it deletes afterwards.

import { A } from "ayy";
import { round_ms, Timings } from "../src/workload.ts";
import { answer_requests } from "./messaging.ts";

/** What opfs.ts asks for */
export type OpfsRequest = { file_count: number };

/** What the worker found: each step's time per file */
export type OpfsResult = { steps: { step: string; ms_per_file: number }[] };

/** The part of FileSystemSyncAccessHandle used here; only the webworker lib declares it */
type SyncAccessHandle = {
	write(buffer: BufferSource, options: { at: number }): number;
	flush(): void;
	close(): void;
};

/** The sync access handles which a run has open, so that a failed run can close them */
class OpenHandles {
	private readonly handles = new Set<SyncAccessHandle>();

	/**
	 * @param file a file in OPFS
	 * @returns a new sync access handle on it
	 */
	async open(file: FileSystemFileHandle): Promise<SyncAccessHandle> {
		const handle = await (file as unknown as { createSyncAccessHandle(): Promise<SyncAccessHandle> }).createSyncAccessHandle();
		this.handles.add(handle);
		return handle;
	}

	/** @param handles open handles to close, one at a time, as PGlite does */
	close(handles: Iterable<SyncAccessHandle>): void {
		for (const handle of handles) {
			handle.close();
			this.handles.delete(handle);
		}
	}

	/** Close every handle still open */
	close_all(): void {
		this.close(this.handles);
	}
}

/**
 * Like Promise.all, but fails only once every promise has settled, so that
 * nothing is still creating or opening a file while a failed run cleans up.
 *
 * @param promises what to wait for
 * @returns what each promise resolved to
 */
async function all_settled<T>(promises: Promise<T>[]): Promise<T[]> {
	const results = await Promise.allSettled(promises);
	const failure = results.find((result) => result.status === "rejected");
	if (failure) {
		throw failure.reason;
	}
	return results.map((result) => (result as PromiseFulfilledResult<T>).value);
}

/**
 * @param dir        an empty directory in OPFS
 * @param file_count how many files to make
 * @param handles    tracks the sync access handles which the steps open
 * @param timings    where to record how long each step took
 */
async function run_steps(dir: FileSystemDirectoryHandle, file_count: number, handles: OpenHandles, timings: Timings): Promise<void> {
	const names = Array.from({ length: file_count }, (_, i) => `f${i}`);
	const files = await timings.time("create a file (all at once)", () => all_settled(names.map((name) => dir.getFileHandle(name, { create: true }))));
	let opened = await timings.time("open a sync access handle (all at once)", () => all_settled(files.map((file) => handles.open(file))));
	const data = new Uint8Array(8192);
	await timings.time("write 8 KB and flush", async () => {
		for (const handle of opened) {
			A.eq(handle.write(data, { at: 0 }), data.length);
			handle.flush();
		}
	});
	await timings.time("close", async () => handles.close(opened));

	opened = await timings.time("open a sync access handle (one at a time)", async () => {
		const one_at_a_time: SyncAccessHandle[] = [];
		for (const file of files) {
			one_at_a_time.push(await handles.open(file));
		}
		return one_at_a_time;
	});
	await timings.time("close, with no writes since opening", async () => handles.close(opened));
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
async function bench({ file_count }: OpfsRequest): Promise<OpfsResult> {
	const root = await navigator.storage.getDirectory();
	const dir_name = `opfs-bench-${crypto.randomUUID()}`;
	const dir = await root.getDirectoryHandle(dir_name, { create: true });
	const handles = new OpenHandles();
	const timings = new Timings();
	try {
		await run_steps(dir, file_count, handles, timings);
	} finally {
		// A failed step can leave handles open, which keep their files from being deleted
		handles.close_all();
		await root.removeEntry(dir_name, { recursive: true });
	}
	return { steps: timings.steps.map(({ step, ms }) => ({ step, ms_per_file: round_ms(ms / file_count) })) };
}

answer_requests(bench);
