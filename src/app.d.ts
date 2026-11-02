// Model-output: Claude Opus 5.5
// See https://svelte.dev/docs/kit/types#app.d.ts

import type { MinimizedDatabaseSession } from "cookied/lib/db/session.js";

declare global {
	namespace App {
		interface Locals {
			/** The session of the logged-in user, as cookied found it; null on a request without a valid session */
			session: MinimizedDatabaseSession | null;
		}
	}
}

export {};
