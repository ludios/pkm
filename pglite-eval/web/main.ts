// Model-output: Claude Opus 5.5

// Runs worker.ts with the database and note count from the URL, e.g.
// ?db=idb://pkm&notes=5000&relaxed, and shows the results, which bench_browser.ts
// reads from `window.bench`.

import { parse_note_count } from "../src/workload.ts";
import type { BenchRequest, BenchResponse } from "./worker.ts";

/** What the page puts in `window.bench` */
export type PageResult = Exclude<BenchResponse, { error: string }> & {
	/** From the start of navigation until the database could take queries */
	ready_ms: number;
	/** How much the origin stores, from navigator.storage.estimate() */
	storage_bytes: number | undefined;
} | { error: string };

const params = new URLSearchParams(location.search);
const request: BenchRequest = {
	data_dir: params.get("db") ?? "idb://pkm",
	note_count: parse_note_count(params.get("notes")),
	relaxed_durability: params.has("relaxed"),
};

/** @param result what to show, and leave for bench_browser.ts */
function report(result: PageResult): void {
	Object.assign(window, { bench: result });
	document.querySelector("pre")!.textContent = JSON.stringify(result, null, "\t");
}

const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
worker.onerror = (event) => report({ error: `the worker failed: ${event.message}` });
worker.onmessage = async (event: MessageEvent<BenchResponse>) => {
	const response = event.data;
	report("error" in response ? response : {
		...response,
		ready_ms: response.ready_at - performance.timeOrigin,
		storage_bytes: (await navigator.storage.estimate()).usage,
	});
};
worker.postMessage(request);
