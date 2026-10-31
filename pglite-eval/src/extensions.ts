// Model-output: Claude Opus 5.5

import type { Extension } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";

/**
 * The periods extension from build-pglite.sh. It loads only into
 * `custom_wasm_url`'s backend; the npm package's lacks functions it calls.
 */
export const periods: Extension = {
	name: "periods",
	setup: async () => ({ bundlePath: new URL("../vendor/periods.tar.gz", import.meta.url) }),
};

/** The extensions which a client's database needs: periods, and what it requires, and pg_trgm, for searches */
export const client_extensions = { btree_gist, periods, pg_trgm };

/** The backend from build-pglite.sh, for PGlite's `pgliteWasmModule` option */
export const custom_wasm_url = new URL("../vendor/pglite.wasm", import.meta.url);
