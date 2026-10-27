// Model-output: Claude Opus 5.5

import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
	root: "web",
	resolve: {
		alias: { "node:util": fileURLToPath(new URL("web/node_util.ts", import.meta.url)) },
	},
	build: { outDir: "../dist", emptyOutDir: true, target: "esnext" },
	worker: { format: "es" },
	// PGlite finds its .wasm and .data files relative to its own modules
	optimizeDeps: { exclude: ["@electric-sql/pglite"] },
});
