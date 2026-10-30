// Model-output: Claude Opus 5.5
// See https://svelte.dev/docs/kit/types#app.d.ts

declare global {
	namespace App {
		interface Locals {
			/** The logged-in user; null on a request without a valid session */
			user: { id: number; username: string; session_id: number } | null;
		}
	}
}

export {};
