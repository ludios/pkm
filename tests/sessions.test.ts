// Model-output: Claude Opus 5.5

import { SessionsQuery } from "cookied/lib/db/session.js";
import { SessionCookie } from "cookied/lib/session.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { SESSION_IDENTIFIERS } from "../src/lib/server/app.ts";
import { fresh_database, insert_user } from "./test_db.ts";

let sql: postgres.Sql;

beforeAll(() => {
	sql = fresh_database();
}, 60_000);

afterAll(async () => {
	await sql?.end();
});

// Through pkm.new_session and pkm.sessions_view
describe("cookied's SessionsQuery, on pkm's tables", () => {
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
