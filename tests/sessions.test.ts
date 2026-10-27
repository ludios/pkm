// Model-output: Claude Opus 5.5

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { fresh_database, insert_user } from "./test_db.ts";

let sql: postgres.Sql;

beforeAll(() => {
	sql = fresh_database();
}, 60_000);

afterAll(async () => {
	await sql?.end();
});

describe("new_session", () => {
	it("creates a session which sessions_view shows with its username", async () => {
		const user_id = await insert_user(sql, "Tester");
		const [created] = await sql`
			SELECT id::int, secret
			FROM pkm.new_session(${user_id}, 'test-agent') AS (id bigint, secret bytea)
		`;
		expect(created!["secret"]).toHaveLength(16);

		const [session] = await sql`
			SELECT user_id::int, username, user_agent_seen_first, octet_length(hashed_secret) AS hashed_secret_length
			FROM pkm.sessions_view
			WHERE id = ${created!["id"]}
		`;
		expect(session).toEqual({
			user_id,
			username:              "Tester",
			user_agent_seen_first: "test-agent",
			hashed_secret_length:  16,
		});
	});
});
