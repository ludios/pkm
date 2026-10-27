// Model-output: Claude Opus 5.5

// The part of node:util which ayy uses to describe values in its messages

/**
 * @param value anything
 * @returns a description of `value` for an assertion message
 */
export function inspect(value: unknown): string {
	try {
		return JSON.stringify(value) ?? String(value);
	} catch {
		return String(value);
	}
}
