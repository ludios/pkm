// Model-output: Claude Opus 5.5

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { delete_note, find_related, get_note } from "../src/lib/server/notes.ts";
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
 * @param tweet   the tweet object, by default a minimal one with the right id
 */
async function insert_tweet(id: string, note_id: number | null, tweet: object = { id_str: id, full_text: "hello" }): Promise<void> {
	await sql`
		INSERT INTO pkm.tweets (owner_id, id, note_id, tweet)
		VALUES (${owner_id}, ${id}, ${note_id}, ${sql.json(tweet as postgres.JSONValue)})
	`;
}

describe("tweets", () => {
	it("give their note the tweet's URL as where it came from", async () => {
		const note_id = await insert_note(sql, owner_id, "hello");
		expect((await get_note(sql, owner_id, note_id)).orig).toBeNull();
		await insert_tweet("1003548649618591744", note_id);
		expect((await get_note(sql, owner_id, note_id)).orig).toBe("https://x.com/i/status/1003548649618591744");
	});

	it("keep the tweet when its note is deleted", async () => {
		const note_id = await insert_note(sql, owner_id, "hello");
		await insert_tweet("1207732523716902912", note_id);
		await sql`DELETE FROM pkm.notes WHERE id = ${note_id}`;
		const [row] = await sql`SELECT note_id, tweet ->> 'full_text' AS text FROM pkm.tweets WHERE id = 1207732523716902912`;
		expect(row).toEqual({ note_id: null, text: "hello" });
	});

	it("stay links to the tweet in other notes once their note is deleted", async () => {
		const note_id = await insert_note(sql, owner_id, "a tweet");
		await insert_tweet("1300000000000000001", note_id);
		const quoting = await get_note(sql, owner_id, await insert_note(sql, owner_id, "https://x.com/someone/status/1300000000000000001"));
		expect((await find_related(sql, owner_id, [quoting], [])).tweet_notes).toEqual({ "1300000000000000001": note_id });
		await delete_note(sql, owner_id, note_id);
		expect(await find_related(sql, owner_id, [quoting], [])).toEqual({ notes: {}, tweet_notes: {} });
	});

	it("reject a tweet whose id_str is not its id", async () => {
		const note_id = await insert_note(sql, owner_id, "hello");
		for (const tweet of [{ id_str: "3" }, {}, { id_str: null }, { tweet: { id_str: "2" } }]) {
			await expect(insert_tweet("2", note_id, tweet)).rejects.toMatchObject({
				constraint_name: "tweets_check",
			});
		}
	});

	it("must have a note when inserted", async () => {
		await expect(insert_tweet("5", null)).rejects.toMatchObject({
			message: "a new tweet must have a note",
		});
	});

	it("forbid changing owner_id, id, or tweet, or pointing at another note", async () => {
		const note_id = await insert_note(sql, owner_id, "hello");
		const other   = await insert_note(sql, owner_id, "another");
		await insert_tweet("1565239817729781760", note_id);
		for (const assignment of [
			sql`owner_id = ${await insert_user(sql, "someone")}`,
			sql`id = 4`,
			sql`tweet = ${sql.json({ id_str: "1565239817729781760", full_text: "edited" })}`,
			sql`note_id = ${other}`,
		]) {
			await expect(sql`UPDATE pkm.tweets SET ${assignment} WHERE id = 1565239817729781760`).rejects.toMatchObject({
				message: "cannot change owner_id, id, or tweet, or note_id except to NULL",
			});
		}
	});

	it("forbid a note of another owner", async () => {
		const theirs = await insert_note(sql, await insert_user(sql, "other"), "theirs");
		await expect(insert_tweet("6", theirs)).rejects.toMatchObject({
			constraint_name: "tweets_owner_id_note_id_fkey",
		});
	});

	it("forbid truncate", async () => {
		await expect(sql`TRUNCATE pkm.tweets`).rejects.toMatchObject({
			message: "truncate is forbidden",
		});
	});
});
