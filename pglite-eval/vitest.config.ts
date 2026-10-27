// Model-output: Claude Opus 5.5

// Runs the repository's tests/ on PGlite by substituting src/test_db.ts for
// tests/test_db.ts. It must run under the root's vitest, which the tests
// import; see "test:pkm" in package.json.

import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
	resolve: {
		alias: [{ find: /^\.\/test_db\.ts$/, replacement: fileURLToPath(new URL("src/test_db.ts", import.meta.url)) }],
	},
	test: {
		include: ["tests/**/*.test.ts"],
		// PGlite has one backend, which runs one transaction at a time, so a
		// test which commits on one connection while another's transaction is
		// open can only time out, and leaves that transaction to break the
		// rest of its file.
		testNamePattern: /^(?!.*while an edit which began earlier is uncommitted)/,
		testTimeout: 10_000,
	},
});
