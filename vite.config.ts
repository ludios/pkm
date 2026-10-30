// Model-output: Claude Opus 5.5
import adapter from "@sveltejs/adapter-node";
import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
	plugins: [
		sveltekit({
			// `node build` serves the app; README.md says with what environment.
			adapter: adapter(),
		}),
	],
	server: {
		// The other agents' checkouts each carry a copy of the app.
		watch: {
			ignored: ["**/.worktrees/**", "**/.claude/worktrees/**", "**/pglite-eval/**"],
		},
	},
	test: {
		// pglite-eval runs the schema tests on PGlite with a config of its own;
		// tests/e2e runs with vitest.e2e.config.ts.
		exclude: ["**/node_modules/**", "pglite-eval/**", "tests/e2e/**", ".worktrees/**", ".claude/worktrees/**"],
	},
});
