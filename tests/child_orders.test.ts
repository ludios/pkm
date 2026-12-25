import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { fresh_database, insert_note, insert_user } from "./test_db.ts";

let sql: postgres.Sql;
let owner_id: number;
/** A note, and its three children */
let parent: number;
let a: number;
let b: number;
let c: number;

beforeAll(async () => {
	sql = fresh_database();
	owner_id = await insert_user(sql, "outliner");
}, 60_000);

afterAll(async () => {
	await sql?.end();
});

beforeEach(async () => {
	parent = await insert_note(sql, owner_id, "parent");
	a      = await insert_note(sql, owner_id, "a", "text", parent);
	b      = await insert_note(sql, owner_id, "b", "text", parent);
	c      = await insert_note(sql, owner_id, "c", "text", parent);
});

/** Write a note's list of children, in place of any it has */
async function put(parent_id: number, child_ids: (number | null)[], skipped_levels: (number | null)[]): Promise<void> {
	await sql`
		INSERT INTO pkm.child_orders (parent_id, child_ids, skipped_levels)
		VALUES (${parent_id}, ${child_ids}::int[], ${skipped_levels}::int[])
		ON CONFLICT (parent_id) DO UPDATE SET child_ids = EXCLUDED.child_ids, skipped_levels = EXCLUDED.skipped_levels
	`;
}

/** @returns the note's row, or undefined */
async function row_of(parent_id: number): Promise<postgres.Row | undefined> {
	return (await sql`SELECT child_ids, skipped_levels FROM pkm.child_orders WHERE parent_id = ${parent_id}`)[0];
}

describe("child_orders", () => {
	it("keeps an order of a note's children, which can change", async () => {
		await put(parent, [c, a, b], [0, 0, 0]);
		await put(parent, [b, c], [2, 1]);
		expect(await row_of(parent)).toEqual({ child_ids: [b, c], skipped_levels: [2, 1] });
	});

	it("rejects an id twice, and one which isn't a child's", async () => {
		const elsewhere = await insert_note(sql, owner_id, "elsewhere");
		const message = `child_ids of note ${parent} must be ids of its children, each once`;
		for (const child_ids of [[a, b, a], [a, elsewhere], [a, parent], [0], [null]]) {
			await expect(put(parent, child_ids, child_ids.map(() => 0))).rejects.toThrow(message);
		}
	});

	it("rejects a list of lists", async () => {
		await expect(sql`INSERT INTO pkm.child_orders VALUES (${parent}, ${[[a, b]]}::int[], ${[0, 0]}::int[])`).rejects.toThrow("child_orders_child_ids_check");
	});

	it("rejects a child which skips more levels than the one before it, whose child it would be", async () => {
		await expect(put(parent, [a, b], [0, 1])).rejects.toThrow(`a child of note ${parent} cannot skip more levels than the one before it`);
	});

	it("rejects an empty list, lists of different lengths, and a number of levels out of range", async () => {
		await expect(put(parent, [], [])).rejects.toMatchObject({ constraint_name: "child_orders_child_ids_check" });
		await expect(put(parent, [a, b], [0])).rejects.toMatchObject({ constraint_name: "child_orders_check" });
		for (const skipped of [-1, 1000, null]) {
			await expect(put(parent, [a], [skipped])).rejects.toMatchObject({ constraint_name: "child_orders_skipped_levels_check" });
		}
		await put(parent, [a], [999]);
	});

	it("stays as it was when a child moves elsewhere", async () => {
		await put(parent, [c, a, b], [0, 0, 0]);
		await sql`UPDATE pkm.notes SET parent_id = ${b} WHERE id = ${a}`;
		expect(await row_of(parent)).toEqual({ child_ids: [c, a, b], skipped_levels: [0, 0, 0] });
		await expect(put(parent, [a, b], [0, 0])).rejects.toThrow("must be ids of its children");
	});

	it("goes when its note's row is removed, but not when the note is only deleted", async () => {
		const loner = await insert_note(sql, owner_id, "loner");
		const child = await insert_note(sql, owner_id, "child", "text", loner);
		await put(loner, [child], [0]);
		await sql`UPDATE pkm.notes SET delete_time = now() WHERE id = ${loner}`;
		expect(await row_of(loner)).toEqual({ child_ids: [child], skipped_levels: [0] });
		await sql`DELETE FROM pkm.notes WHERE id = ${child}`;
		await sql`DELETE FROM pkm.notes WHERE id = ${loner}`;
		expect(await row_of(loner)).toBeUndefined();
	});

	it("cannot go to another note, or be truncated", async () => {
		await put(parent, [a], [0]);
		await sql`UPDATE pkm.notes SET parent_id = ${b} WHERE id = ${a}`;
		await expect(sql`UPDATE pkm.child_orders SET parent_id = ${b} WHERE parent_id = ${parent}`).rejects.toThrow("cannot change parent_id");
		await expect(sql`TRUNCATE pkm.child_orders`).rejects.toThrow("truncate is forbidden");
	});
});
