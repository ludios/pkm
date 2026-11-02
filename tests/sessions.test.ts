// Model-output: Claude Opus 5.5

import { SessionsQuery } from "cookied/lib/db/session.js";
import { SessionCookie } from "cookied/lib/session.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { SESSION_IDENTIFIERS } from "../src/lib/server/app.ts";
import { connect } from "../src/lib/server/db.ts";
import { fresh_database_dir, insert_user, test_database_env } from "./test_db.ts";

let sql: postgres.Sql;

beforeAll(() => {
	// A pool as the app makes it, int8 parsing and all, as cookied gets it
	Object.assign(process.env, test_database_env(fresh_database_dir()));
	sql = connect(2);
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

describe("cookied's SessionsQuery, on pkm's tables and the app's pool", () => {
	it("creates a session, accepts its cookie only with its secret, and deletes it", async () => {
		const user_id = await insert_user(sql, "Cookie-Tester");
		const sessions = new SessionsQuery({ identifiers: SESSION_IDENTIFIERS, sql });
		const { id, secret } = await sessions.create(user_id, "test-agent");
		const cookie = new SessionCookie(id, secret);
		expect(await sessions.validate(cookie)).toMatchObject({ id, user_id, username: "Cookie-Tester", user_agent_seen_first: "test-agent" });
		expect(await sessions.validate(new SessionCookie(id, Buffer.alloc(16)))).toBeNull();

		await sessions.delete_by_ids_and_user_id([id], user_id);
		expect(await sessions.validate(cookie)).toBeNull();
	});
});
