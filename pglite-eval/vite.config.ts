// Model-output: Claude Opus 5.5

import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

/**
 * @param relative a path relative to this file
 * @returns the absolute path, so that it doesn't depend on the working directory
 */
function here(relative: string): string {
	return fileURLToPath(new URL(relative, import.meta.url));
}

export default defineConfig({
	root: here("web"),
	resolve: {
		alias: { "node:util": here("web/node_util.ts") },
	},
	build: {
		outDir: here("dist"),
		emptyOutDir: true,
		target: "esnext",
		rolldownOptions: { input: { index: here("web/index.html"), opfs: here("web/opfs.html") } },
	},
	worker: { format: "es" },
	// PGlite finds its .wasm and .data files relative to its own modules
	optimizeDeps: { exclude: ["@electric-sql/pglite"] },
});
