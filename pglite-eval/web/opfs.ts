// Model-output: Claude Opus 5.5

// Runs opfs_worker.ts on the number of files in the URL, e.g. ?files=100,
// and shows each step's time per file, with the browser's name, to copy.

import { A } from "ayy";
import type { OpfsRequest, OpfsResponse } from "./opfs_worker.ts";

/** @param response what to show, and leave in `window.bench` for scripts */
function show(response: OpfsResponse): void {
	Object.assign(window, { bench: response });
	const lines = "error" in response
		? [`failed: ${response.error}`]
		: response.steps.map(({ step, ms_per_file }) => `${step.padEnd(42)} ${ms_per_file} ms per file`);
	document.querySelector("pre")!.textContent = [navigator.userAgent, `${request.file_count} files`, "", ...lines].join("\n");
}

const request: OpfsRequest = { file_count: Number(new URLSearchParams(location.search).get("files") ?? 100) };
A(Number.isInteger(request.file_count), `?files= must be an integer`);
A.gte(request.file_count, 1);

const worker = new Worker(new URL("./opfs_worker.ts", import.meta.url), { type: "module" });
worker.onerror = (event) => show({ error: `the worker failed: ${event.message}` });
worker.onmessage = (event: MessageEvent<OpfsResponse>) => show(event.data);
worker.postMessage(request);
