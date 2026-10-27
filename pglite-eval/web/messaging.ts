// Model-output: Claude Opus 5.5

// How the benchmark pages talk to their workers, and show what they found.

/** A worker's answer: what it found, or why it failed */
export type Answer<T> = T | { error: string };

/**
 * In a worker, answer each request with what `handler` returns, or with the
 * error it throws.
 *
 * @param handler does what a request asks
 */
export function answer_requests<Request, Result>(handler: (request: Request) => Promise<Result>): void {
	self.onmessage = async (event: MessageEvent<Request>) => {
		let answer: Answer<Result>;
		try {
			answer = await handler(event.data);
		} catch (error) {
			answer = { error: String(error) };
		}
		self.postMessage(answer);
	};
}

/**
 * Send a worker a request, and pass on its answer, or why it failed.
 *
 * @param worker    a worker which calls answer_requests, made by the caller,
 *                  since Vite bundles only a `new Worker(new URL(...))` it sees
 * @param request   what to ask
 * @param on_answer gets the answer
 */
export function ask_worker<Request, Result>(worker: Worker, request: Request, on_answer: (answer: Answer<Result>) => void): void {
	// When the worker's script doesn't load, the event has no message
	worker.onerror = (event) => on_answer({ error: `the worker failed: ${event.message || "it didn't load"}` });
	worker.onmessage = (event: MessageEvent<Answer<Result>>) => on_answer(event.data);
	worker.postMessage(request);
}

/**
 * Show what a page found, under the browser's name, and leave it in
 * `window.bench` for scripts such as bench_browser.ts.
 *
 * @param result what scripts read
 * @param lines  what people read
 */
export function show(result: unknown, lines: string[]): void {
	Object.assign(window, { bench: result });
	document.querySelector("pre")!.textContent = [navigator.userAgent, ...lines].join("\n");
}
