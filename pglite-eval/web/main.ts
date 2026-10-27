// Model-output: Claude Opus 5.5

// Runs worker.ts with the database and note count from the URL, e.g.
// ?db=idb://pkm&notes=5000&relaxed, and shows the results, which bench_browser.ts
// reads from `window.bench`.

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
	note_count: Number(params.get("notes") ?? 5000),
	relaxed_durability: params.has("relaxed"),
};

const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
worker.onmessage = async (event: MessageEvent<BenchResponse>) => {
	const response = event.data;
	const result: PageResult = "error" in response ? response : {
		...response,
		ready_ms: response.ready_at - performance.timeOrigin,
		storage_bytes: (await navigator.storage.estimate()).usage,
	};
	Object.assign(window, { bench: result });
	document.querySelector("pre")!.textContent = JSON.stringify(result, null, "\t");
};
worker.postMessage(request);
