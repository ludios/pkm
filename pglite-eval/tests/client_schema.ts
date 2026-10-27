// Model-output: Claude Opus 5.5

// Run by vitest.config.ts. Not named *.test.ts, so that the root's vitest,
// which lacks this package's dependencies, doesn't run it.

import { describe, expect, it } from "vitest";
import { open_pglite, read_pkm_schema_sql } from "../src/node_db.ts";
import { pkm_schema_sql } from "../src/schema.ts";

describe("a client's database", () => {
	it("has the pkm schema without sessions or pgcrypto", async () => {
		const db = await open_pglite("client");
		try {
			await db.exec(read_pkm_schema_sql("client"));
			const { rows: [row] } = await db.query(`
				SELECT
					to_regclass('pkm.notes') IS NOT NULL AS notes,
					to_regclass('pkm.sessions') IS NOT NULL AS sessions,
					EXISTS (SELECT FROM pg_extension WHERE extname = 'pgcrypto') AS pgcrypto
			`);
			expect(row).toEqual({ notes: true, sessions: false, pgcrypto: false });
		} finally {
			await db.close();
		}
	});

	it("isn't made from a schema/ which no longer includes sessions.sql as expected", () => {
		const files: Record<string, string> = {
			"extensions.sql": "CREATE EXTENSION IF NOT EXISTS pgcrypto;\n",
			"schema.sql": "\\ir notes.sql\n",
			"notes.sql": "",
		};
		expect(() => pkm_schema_sql((name) => files[name]!, "client")).toThrow(/"\\\\ir sessions.sql"/);
	});
});
