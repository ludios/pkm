# Bumping dependencies

- `pnpm outdated` doesn't list the git dependencies (`postgres` from ludios/postgres#prime, and `cookied`). Compare each commit in pnpm-lock.yaml with `git ls-remote`, and update with `pnpm update postgres`. Don't pass `--latest`, which may swap in the `postgres` package from npm.
- TypeScript 7 (the Go port) ships no JS compiler API: its `typescript` package exports only `version.cjs` and `unstable/*`. svelte-check 4.7.9 and @sveltejs/kit 3.4.1 declare `typescript: ^6` as a peer, so stay on 6.x until both accept 7.
- `pnpm lint` (oxlint) prints nothing when the code is clean.
- `pnpm test` leaves out tests/e2e. After bumping svelte, kit, vite, adapter-node, or puppeteer-core, also run `pnpm build` and `pnpm test:e2e` (about 65 s; it starts Chrome and a dev server).
- pglite-eval/ has its own package.json and lockfile. Its `vendor/pglite.wasm` is built by `build-pglite.sh` from the postgres-pglite commit of one PGlite version, so bumping `@electric-sql/pglite` means rebuilding that (docker, about 3 GB) and rechecking the README's findings.
