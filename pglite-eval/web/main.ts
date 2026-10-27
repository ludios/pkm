// Model-output: Claude Opus 5.5

// Runs worker.ts with the database and note count from the URL, e.g.
// ?db=idb://pkm&notes=5000&relaxed, and shows the results, which
// bench_browser.ts reads from `window.bench`.

import { parse_note_count, round_ms } from "../src/workload.ts";
import { type Answer, ask_worker, show } from "./messaging.ts";
import type { BenchRequest, BenchResult } from "./worker.ts";

/** What the page puts in `window.bench` */
export type PageResult = Answer<BenchResult & {
	/** From the start of navigation until the database could take queries */
	ready_ms: number;
	/** How much the origin stores, from navigator.storage.estimate() */
	storage_bytes: number | undefined;
}>;

/** @returns what the URL asks the worker to do */
function read_request(): BenchRequest {
	const params = new URLSearchParams(location.search);
	return {
		data_dir: params.get("db") ?? "idb://pkm",
		note_count: parse_note_count(params.get("notes")),
		relaxed_durability: params.has("relaxed"),
	};
}

/**
 * @param request what the worker was asked
 * @param result  what the page found
 * @returns the result, for people
 */
function describe(request: BenchRequest, result: PageResult): string[] {
	const asked = `${request.data_dir}${request.relaxed_durability ? " relaxed" : ""}, ${request.note_count} notes`;
	if ("error" in result) {
		return [asked, "", `failed: ${result.error}`];
	}
	const stored = result.storage_bytes === undefined ? "an unknown amount" : `${(result.storage_bytes / 1e6).toFixed(1)} MB`;
	return [
		asked,
		"",
		`${result.created ? "first" : "return"} visit: the database was ready ${Math.round(result.ready_ms)} ms after the page began to load`,
		`the origin stores ${stored}`,
		"",
		...result.timings.map(({ step, ms }) => `${step.padEnd(48)} ${round_ms(ms)} ms`),
	];
}

try {
	const request = read_request();
	const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
	ask_worker<BenchRequest, BenchResult>(worker, request, async (answer) => {
		const result: PageResult = "error" in answer ? answer : {
			...answer,
			ready_ms: answer.ready_at - performance.timeOrigin,
			storage_bytes: (await navigator.storage.estimate()).usage,
		};
		show(result, describe(request, result));
	});
} catch (error) {
	show({ error: String(error) }, ["", `failed: ${error}`]);
}
