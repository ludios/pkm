import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, api } from "./api.ts";

afterEach(() => {
	vi.unstubAllGlobals();
});

/** Have the server answer with `status`, and with a body whose first half arrives before the connection breaks */
function answer_half(status: number): void {
	vi.stubGlobal("fetch", () => {
		const body = new ReadableStream({
			start: (controller) => {
				controller.enqueue(new TextEncoder().encode('{"entries": ['));
				controller.error(new TypeError("network error"));
			},
		});
		return Promise.resolve(new Response(body, { status }));
	});
}

describe("api", () => {
	it("doesn't take an answer which broke off for an empty one", async () => {
		answer_half(200);
		await expect(api("GET", "/api/outline?note=1")).rejects.toThrow(TypeError);
	});

	it("says that the server refused even if the reason didn't arrive", async () => {
		answer_half(500);
		await expect(api("GET", "/api/outline?note=1")).rejects.toThrow(new ApiError(500, {}));
	});
});
