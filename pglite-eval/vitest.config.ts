// Runs the repository's tests/ on PGlite, substituting src/test_db.ts for
// tests/test_db.ts, along with this package's own tests/. It must run under
// the root's vitest, which the tests import; see "test:pkm" in package.json.

import { svelte } from "@sveltejs/vite-plugin-svelte";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
	// For the page's class which tests/outline.test.ts drives, in a .svelte.ts
	plugins: [svelte()],
	resolve: {
		alias: [{ find: /^\.\/test_db\.ts$/, replacement: fileURLToPath(new URL("src/test_db.ts", import.meta.url)) }],
	},
	test: {
		include: ["tests/**/*.test.ts", "pglite-eval/tests/*.ts"],
		// The web app in a browser, against PostgreSQL; see vitest.e2e.config.ts
		exclude: ["tests/e2e/**"],
		// PGlite has one backend, which runs one transaction at a time, so a
		// test which commits on one connection while another's transaction is
		// open can only time out, and leaves that transaction to break the
		// rest of its file. And its clock ticks in milliseconds, so updates
		// within one share a row_start, and periods keeps no history for the
		// empty periods between them.
		testNamePattern: /^(?!.*(while an edit which began earlier is uncommitted|under REPEATABLE READ which another move|records the agent which wrote each revision|lists each revision once|lists a deleted note's revisions))/,
		testTimeout: 10_000,
	},
});
