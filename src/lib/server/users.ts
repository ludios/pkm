// Model-output: Claude Opus 5.5

// Users, as schema/users.sql keeps them. cookied checks their passwords and
// keeps their sessions.

import { getLogger } from "@logtape/logtape";
import type { Sql } from "./notes.ts";

const log = getLogger(["pkm", "users"]);

export interface User {
	id:       number;
	username: string;
}

/**
 * @param username a pkm.username: letters, digits, and inner dashes
 * @param password as typed; not empty
 * @returns the new user's id
 */
export async function create_user(sql: Sql, username: string, password: string): Promise<number> {
	// Imported only here: at import, cookied's password module checks that
	// node:crypto can compute argon2, which no other command of the CLI needs
	const { hash_password } = await import("cookied/lib/password.js");
	const hashed_password = await hash_password(password);
	const [row] = await sql`
		INSERT INTO pkm.users (username, hashed_password)
		VALUES (${username}, ${hashed_password})
		RETURNING id
	`;
	log.info("created user {username}", { username });
	return row!["id"] as number;
}

/** @returns the user whose username is `username`, ignoring case, or null */
export async function find_user(sql: Sql, username: string): Promise<User | null> {
	const [row] = await sql`
		SELECT id, username FROM pkm.users WHERE lower(username) = ${username.toLowerCase()}
	`;
	return row === undefined ? null : { id: row["id"] as number, username: row["username"] as string };
}

/** @returns every user, oldest first */
export async function list_users(sql: Sql): Promise<User[]> {
	const rows = await sql`SELECT id, username FROM pkm.users ORDER BY id`;
	return rows.map((row) => ({ id: row["id"] as number, username: row["username"] as string }));
}
