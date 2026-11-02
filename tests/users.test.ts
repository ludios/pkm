import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { create_user } from "../src/lib/server/users.ts";
import { fresh_database } from "./test_db.ts";

let sql: postgres.Sql;

beforeAll(() => {
	sql = fresh_database();
}, 60_000);

afterAll(async () => {
	await sql?.end();
});

// schema/users.sql copies its CHECK from cookied's; these tell when the copy,
// or what cookied's hash_password writes, has moved away from the other
describe("the CHECK on pkm.users.hashed_password", () => {
	it("admits what create_user writes, with cookied's hash_password", async () => {
		await expect(create_user(sql, "Hashed", "a password")).resolves.toBeDefined();
	});

	it("refuses what cookied's verify_password doesn't parse", async () => {
		for (const hashed_password of [
			"",
			"not-a-real-hash",
			// A cost of 0
			"$argon2id$v=19$m=0,t=1,p=1$AAAAAAAAAAA$AAAAAAAAAAA",
			// Bits after the salt's last whole byte which aren't 0
			"$argon2id$v=19$m=8,t=1,p=1$AAAAAAAAAAB$AAAAAAAAAAA",
		]) {
			await expect(sql`
				INSERT INTO pkm.users (username, hashed_password) VALUES ('Refused', ${hashed_password})
			`).rejects.toMatchObject({ constraint_name: "users_hashed_password_check" });
		}
	});
});
