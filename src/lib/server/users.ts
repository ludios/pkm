// Model-output: Claude Opus 5.5

// Users, their passwords, and their sessions, as schema/users.sql and
// schema/sessions.sql keep them.

import { getLogger } from "@logtape/logtape";
import { A } from "ayy";
import { argon2id, argon2Verify } from "hash-wasm";
import { randomBytes } from "node:crypto";
import type { Sql } from "./notes.ts";

const log = getLogger(["pkm", "users"]);

export interface User {
	id:       number;
	username: string;
}

/**
 * @param password as typed
 * @returns an encoded argon2id hash, with OWASP's suggested cost (19 MiB, 2 passes)
 */
export async function hash_password(password: string): Promise<string> {
	return await argon2id({
		password,
		salt:        randomBytes(16),
		parallelism: 1,
		iterations:  2,
		memorySize:  19456,
		hashLength:  32,
		outputType:  "encoded",
	});
}

/**
 * @param username a pkm.username: letters, digits, and inner dashes
 * @returns the new user's id
 */
export async function create_user(sql: Sql, username: string, password: string): Promise<number> {
	A.gte(password.length, 1);
	const [row] = await sql`
		INSERT INTO pkm.users (username, hashed_password)
		VALUES (${username}, ${await hash_password(password)})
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

/**
 * A hash with the cost of hash_password's, of a random password nobody kept,
 * to check passwords against for a username which doesn't exist
 */
export const DECOY_HASH = "$argon2id$v=19$m=19456,t=2,p=1$YkxwvMZQhAhx4k+F64r/UQ$xd684GRj0GuGapSxoNolMj0G4jitKDnwU+eDWEv/KNQ";

/**
 * @returns the user, if `password` is theirs; otherwise null. Takes as long
 *          for a username which doesn't exist, so that timing can't tell.
 */
export async function check_password(sql: Sql, username: string, password: string): Promise<User | null> {
	const [row] = await sql`
		SELECT id, username, hashed_password FROM pkm.users WHERE lower(username) = ${username.toLowerCase()}
	`;
	if (row === undefined) {
		await argon2Verify({ password, hash: DECOY_HASH });
		log.info("login as {username}, who doesn't exist", { username });
		return null;
	}
	if (!await argon2Verify({ password, hash: row["hashed_password"] as string })) {
		log.info("login as {username} with the wrong password", { username });
		return null;
	}
	return { id: row["id"] as number, username: row["username"] as string };
}

/** A session's id and secret, as a cookie carries them */
export interface SessionToken {
	id:     number;
	/** 16 random bytes */
	secret: Uint8Array;
}

/**
 * @param user_agent the browser's User-Agent, to tell sessions apart
 */
export async function create_session(sql: Sql, user_id: number, user_agent: string): Promise<SessionToken> {
	const [row] = await sql`
		SELECT id, secret FROM pkm.new_session(${user_id}, ${user_agent}) AS (id bigint, secret bytea)
	`;
	log.info("created session {id} for user {user_id}", { id: row!["id"], user_id });
	return { id: row!["id"] as number, secret: row!["secret"] as Uint8Array };
}

/** @returns the session's user, if the session exists and `secret` is its own; otherwise null */
export async function session_user(sql: Sql, token: SessionToken): Promise<User | null> {
	const [row] = await sql`
		SELECT u.id, u.username
		FROM pkm.sessions AS s
		JOIN pkm.users AS u ON u.id = s.user_id
		WHERE s.id = ${token.id} AND s.hashed_secret = substring(sha384(${token.secret}) from 1 for 16)
	`;
	return row === undefined ? null : { id: row["id"] as number, username: row["username"] as string };
}

export async function delete_session(sql: Sql, id: number): Promise<void> {
	await sql`DELETE FROM pkm.sessions WHERE id = ${id}`;
	log.info("deleted session {id}", { id });
}

/** @returns the cookie's value for a session: its id, a dot, and its secret in base64url */
export function format_token(token: SessionToken): string {
	A.eq(token.secret.length, 16);
	return `${token.id}.${Buffer.from(token.secret).toString("base64url")}`;
}

/** @returns the session which a cookie's value names, or null if it's malformed */
export function parse_token(value: string): SessionToken | null {
	const match = /^([1-9][0-9]{0,12})\.([A-Za-z0-9_-]{22})$/.exec(value);
	if (match === null) {
		return null;
	}
	const secret = Buffer.from(match[2]!, "base64url");
	// 22 base64url characters can carry 132 bits; only the canonical encoding of 16 bytes is accepted
	if (secret.length !== 16 || secret.toString("base64url") !== match[2]) {
		return null;
	}
	return { id: Number(match[1]), secret: new Uint8Array(secret) };
}
