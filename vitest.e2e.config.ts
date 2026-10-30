// Model-output: Claude Opus 5.5

// tests/e2e, which `pnpm test` leaves out: they start Chrome and a dev server.

import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		include:     ["tests/e2e/**/*.test.ts"],
		testTimeout: 30_000,
		// One browser and server for the whole file, in order
		fileParallelism: false,
	},
});
