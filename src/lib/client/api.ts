// Model-output: Claude Opus 5.5

/** A response from /api other than 2xx, with what the server said */
export class ApiError extends Error {
	readonly status: number;
	/** The response's JSON, e.g. { error, current } for a 409 */
	readonly body: Record<string, unknown>;

	constructor(status: number, body: Record<string, unknown>) {
		super(typeof body["error"] === "string" ? body["error"] : typeof body["message"] === "string" ? body["message"] : `HTTP ${status}`);
		this.name = "ApiError";
		this.status = status;
		this.body = body;
	}
}

/**
 * @param method  an HTTP method
 * @param path    e.g. "/api/notes"
 * @param body    sent as JSON, if given
 * @returns the response's JSON
 * @throws ApiError, or a TypeError when the server can't be reached
 */
export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
	const response = await fetch(path, {
		method,
		headers: body === undefined ? {} : { "content-type": "application/json" },
		body:    body === undefined ? null : JSON.stringify(body),
	});
	const json = await response.json().catch(() => ({})) as Record<string, unknown>;
	if (!response.ok) {
		if (response.status === 401) {
			location.assign(`/login?next=${encodeURIComponent(location.pathname + location.search)}`);
		}
		throw new ApiError(response.status, json);
	}
	return json as T;
}
