// Model-output: Claude Opus 5.5

// Runs opfs_worker.ts on the number of files in the URL, e.g. ?files=100,
// and shows each step's time per file, with the browser's name, to copy.

import { parse_count } from "../src/workload.ts";
import { type Answer, ask_worker, show } from "./messaging.ts";
import type { OpfsRequest, OpfsResult } from "./opfs_worker.ts";

/**
 * @param request what the worker was asked
 * @param answer  what it answered
 * @returns the answer, for people
 */
function describe(request: OpfsRequest, answer: Answer<OpfsResult>): string[] {
	const lines = "error" in answer
		? [`failed: ${answer.error}`]
		: answer.steps.map(({ step, ms_per_file }) => `${step.padEnd(42)} ${ms_per_file} ms per file`);
	return [`${request.file_count} files`, "", ...lines];
}

try {
	const request: OpfsRequest = { file_count: parse_count(new URLSearchParams(location.search).get("files"), "?files=", 100, 1) };
	const worker = new Worker(new URL("./opfs_worker.ts", import.meta.url), { type: "module" });
	ask_worker<OpfsRequest, OpfsResult>(worker, request, (answer) => show(answer, describe(request, answer)));
} catch (error) {
	show({ error: String(error) }, ["", `failed: ${error}`]);
}
