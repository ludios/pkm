// Model-output: Claude Opus 5.5

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { fresh_database, insert_note, insert_user } from "./test_db.ts";

let sql: postgres.Sql;
let owner_id: number;

beforeAll(async () => {
	sql = fresh_database();
	owner_id = await insert_user(sql, "tweeter");
}, 60_000);

afterAll(async () => {
	await sql?.end();
});

/**
 * @param id      Twitter's id for the tweet
 * @param note_id the pkm.notes id it was imported as
 */
async function insert_tweet(id: string, note_id: number): Promise<void> {
	const tweet = { id_str: id, full_text: "hello" };
	await sql`INSERT INTO pkm.tweets (id, note_id, tweet) VALUES (${id}, ${note_id}, ${sql.json(tweet)})`;
}

describe("tweets", () => {
	it("keep the tweet when its note is deleted", async () => {
		const note_id = await insert_note(sql, owner_id, "hello");
		await insert_tweet("1207732523716902912", note_id);
		await sql`DELETE FROM pkm.notes WHERE id = ${note_id}`;
		const [row] = await sql`SELECT note_id, tweet ->> 'full_text' AS text FROM pkm.tweets WHERE id = 1207732523716902912`;
		expect(row).toEqual({ note_id: null, text: "hello" });
	});

	it("reject a tweet whose id_str is not its id", async () => {
		const note_id = await insert_note(sql, owner_id, "hello");
		await expect(sql`
			INSERT INTO pkm.tweets (id, note_id, tweet) VALUES (2, ${note_id}, ${sql.json({ id_str: "3" })})
		`).rejects.toMatchObject({
			constraint_name: "tweets_check",
		});
	});

	it("forbid changing id or tweet, or pointing at another note", async () => {
		const note_id = await insert_note(sql, owner_id, "hello");
		const other   = await insert_note(sql, owner_id, "another");
		await insert_tweet("1565239817729781760", note_id);
		for (const assignment of [
			sql`id = 4`,
			sql`tweet = ${sql.json({ id_str: "1565239817729781760", full_text: "edited" })}`,
			sql`note_id = ${other}`,
		]) {
			await expect(sql`UPDATE pkm.tweets SET ${assignment} WHERE id = 1565239817729781760`).rejects.toMatchObject({
				message: "cannot change id or tweet, or note_id except to NULL",
			});
		}
	});

	it("forbid truncate", async () => {
		await expect(sql`TRUNCATE pkm.tweets`).rejects.toMatchObject({
			message: "truncate is forbidden",
		});
	});
});
