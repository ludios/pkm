#!/usr/bin/env node

// pkm's command line, for people and agents: the same queries as the web
// app, straight to PostgreSQL, as the libpq environment (PGHOST, PGDATABASE,
// ...) says. `node src/cli/pkm.ts help` lists the commands.

import { configure, getStreamSink } from "@logtape/logtape";
import { Writable } from "node:stream";
import { parseArgs } from "node:util";
import type postgres from "postgres";
import { connect } from "#lib/server/db.ts";
import { oldest_first, type Note, type Revision, type ThreadPage } from "#lib/note.ts";
import { parse_typed_note } from "#lib/refs.ts";
import { configured_origins } from "#lib/server/origins.ts";
import { is_empty, parse_query } from "#lib/search_query.ts";
import {
	EmptyNoteError, NoteNotFoundError, RevisionConflictError, ThreadCycleError,
	create_note, delete_note, edit_note, get_note, get_thread, list_notes, list_revisions, move_note, quoted_by,
} from "#lib/server/notes.ts";
import { fetch_gist, gist_id, import_gist } from "#lib/server/gist.ts";
import { import_archive, read_archive } from "#lib/server/twitter.ts";
import { create_user, find_user, list_users } from "#lib/server/users.ts";

const USAGE = `usage: pkm <command> [options]

Notes:
  add [TEXT...]                 write a note; TEXT, or stdin if none
      [--reply-to ID] [--format markdown|text]
  show ID                       a note
  revisions ID                  every revision of a note, even a deleted one
  thread ID                     the thread a note is in, oldest first, with
                                where deleted notes were
  recent [--limit N]            the newest notes
  search QUERY... [--limit N]   words which must all appear; "a phrase"; -excluded
  quoted-by ID                  notes which quote a note
  edit ID [--if-revision N]     replace a note's text with stdin
  move ID (--to ID | --detach)  make a note reply to another, or to none
  delete ID                     delete a note; its replies stay under it

Admin:
  user-add USERNAME             make a user; password from stdin
  import-twitter ARCHIVE        import a Twitter archive's .zip or directory
  import-gist GIST              import a gist and its comments as a thread, or
                                add the comments since; uses $GITHUB_TOKEN if set

Options:
  --json         print JSON, one note or revision per line
  --user NAME    whose notes (default: $PKM_USER, or the only user)
  --agent NAME   the agent writing, recorded with what it writes (default: $PKM_AGENT)

The database is the one the libpq environment names: PGHOST, PGDATABASE, ...
A note's id is also accepted as its URL.`;

/** A mistake in how pkm was run; exits with status 2 */
class UsageError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "UsageError";
	}
}

interface Options {
	json:         boolean;
	user?:        string;
	agent?:       string;
	limit?:       string;
	"reply-to"?:  string;
	format?:      string;
	"if-revision"?: string;
	to?:          string;
	detach:       boolean;
}

function parse_id(text: string | undefined, what = "ID"): number {
	if (text === undefined) {
		throw new UsageError(`missing ${what}`);
	}
	const id = parse_typed_note(text);
	if (id === null) {
		throw new UsageError(`${what} should be a note's id or URL, not ${JSON.stringify(text)}`);
	}
	return id;
}

function parse_revision(text: string): number {
	if (!/^[1-9]\d{0,8}$/.test(text)) {
		throw new UsageError(`--if-revision should be a revision number, not ${JSON.stringify(text)}`);
	}
	return Number(text);
}

function parse_limit(text: string | undefined): number {
	const limit = Number(text ?? 20);
	if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
		throw new UsageError("--limit should be from 1 to 200");
	}
	return limit;
}

async function read_stdin(): Promise<string> {
	const chunks: Buffer[] = [];
	for await (const chunk of process.stdin) {
		chunks.push(chunk as Buffer);
	}
	return Buffer.concat(chunks).toString("utf8");
}

/** @returns the owner: --user, $PKM_USER, or the database's only user */
async function owner_of(sql: postgres.Sql, options: Options): Promise<number> {
	const name = options.user ?? process.env["PKM_USER"];
	if (name !== undefined) {
		const user = await find_user(sql, name);
		if (user === null) {
			throw new UsageError(`no user ${JSON.stringify(name)}`);
		}
		return user.id;
	}
	const users = await list_users(sql);
	if (users.length !== 1) {
		throw new UsageError(users.length === 0 ? "no users yet; make one with user-add" : "more than one user; say which with --user or $PKM_USER");
	}
	return users[0]!.id;
}

/** @returns an ISO 8601 time from PostgreSQL as e.g. "2026-10-30 23:04", in UTC */
function short_time(iso: string): string {
	return iso.slice(0, 16).replace("T", " ");
}

/**
 * Print notes or revisions: as JSON Lines with --json, or else each as a
 * line of what's known about it, then its body.
 *
 * @param facts what's known about an item, with null for what's left unsaid
 */
function print_bodies<T extends { body: string }>(items: readonly T[], options: Options, facts: (item: T) => (string | null)[]): void {
	for (const item of items) {
		if (options.json) {
			process.stdout.write(JSON.stringify(item) + "\n");
		} else {
			process.stdout.write(`${facts(item).filter((x) => x !== null).join("  ")}\n${item.body}\n\n`);
		}
	}
}

/** @param focus the id of the note to point out */
function print_notes(notes: readonly Note[], options: Options, focus?: number): void {
	print_bodies(notes, options, (note) => [
		`#${note.id}`,
		short_time(note.birth_time),
		note.parent_id === null ? null : `reply to #${note.parent_id}`,
		note.reply_count === 0 ? null : `${note.reply_count} ${note.reply_count === 1 ? "reply" : "replies"}`,
		note.agent === null ? null : `by ${note.agent}`,
		note.source_url === null ? null : `from ${note.source_url}`,
		`r${note.revision}`,
		note.id === focus ? "<--" : null,
	]);
}

/**
 * Print a thread's notes, and the deleted notes which some of them are
 * below, oldest first; a deleted one as its line, without a body
 *
 * @param focus the id of the note to point out
 */
function print_thread(thread: ThreadPage, options: Options, focus: number): void {
	for (const note of [...thread.notes, ...thread.deleted].toSorted(oldest_first)) {
		if (!("deleted" in note)) {
			print_notes([note], options, focus);
		} else if (options.json) {
			process.stdout.write(JSON.stringify(note) + "\n");
		} else {
			const facts = [
				`#${note.id}`,
				short_time(note.birth_time),
				note.parent_id === null ? null : `reply to #${note.parent_id}`,
				"deleted",
				note.id === focus ? "<--" : null,
			];
			process.stdout.write(`${facts.filter((x) => x !== null).join("  ")}\n\n`);
		}
	}
}

function print_revisions(revisions: readonly Revision[], options: Options): void {
	print_bodies(revisions, options, (revision) => [
		`r${revision.revision}`,
		short_time(revision.saved_time),
		revision.agent === null ? null : `by ${revision.agent}`,
	]);
}

async function run(command: string, args: string[], options: Options): Promise<void> {
	const sql = connect(1);
	try {
		const agent = options.agent ?? process.env["PKM_AGENT"] ?? null;
		switch (command) {
			case "add": {
				const body = args.length > 0 ? args.join(" ") : await read_stdin();
				const format = options.format ?? "markdown";
				if (format !== "markdown" && format !== "text") {
					throw new UsageError("--format should be markdown or text");
				}
				const parent_id = options["reply-to"] === undefined ? null : parse_id(options["reply-to"], "--reply-to");
				print_notes([await create_note(sql, await owner_of(sql, options), { body, format, parent_id, agent })], options);
				break;
			}
			case "show":
				print_notes([await get_note(sql, await owner_of(sql, options), parse_id(args[0]))], options);
				break;
			case "revisions":
				print_revisions(await list_revisions(sql, await owner_of(sql, options), parse_id(args[0])), options);
				break;
			case "thread": {
				const id = parse_id(args[0]);
				print_thread(await get_thread(sql, await owner_of(sql, options), id, [], Infinity), options, id);
				break;
			}
			case "recent":
			case "search": {
				const query = parse_query(args.join(" "));
				if (command === "search" && is_empty(query)) {
					throw new UsageError("search for what?");
				}
				const page = await list_notes(sql, await owner_of(sql, options), {
					query:   command === "search" ? query : null,
					before:  null,
					limit:   parse_limit(options.limit),
					origins: [],
				});
				print_notes(page.notes, options);
				break;
			}
			case "quoted-by": {
				const id = parse_id(args[0]);
				const origins = configured_origins();
				if (origins.length === 0) {
					process.stderr.write("pkm: PKM_ORIGINS isn't set, so only quotes by a tweet's URL can be found\n");
				}
				print_notes(await quoted_by(sql, await owner_of(sql, options), id, origins), options);
				break;
			}
			case "edit": {
				const owner = await owner_of(sql, options);
				const id = parse_id(args[0]);
				const body = await read_stdin();
				const expected_revision = options["if-revision"] === undefined
					? (await get_note(sql, owner, id)).revision
					: parse_revision(options["if-revision"]);
				print_notes([await edit_note(sql, owner, id, { body, expected_revision, agent })], options);
				break;
			}
			case "move": {
				if ((options.to === undefined) === !options.detach) {
					throw new UsageError("say where: --to ID or --detach");
				}
				const parent_id = options.detach ? null : parse_id(options.to, "--to");
				print_notes([(await move_note(sql, await owner_of(sql, options), parse_id(args[0]), parent_id)).note], options);
				break;
			}
			case "delete": {
				await delete_note(sql, await owner_of(sql, options), parse_id(args[0]));
				process.stderr.write("deleted\n");
				break;
			}
			case "user-add": {
				const username = args[0];
				if (username === undefined) {
					throw new UsageError("missing USERNAME");
				}
				const password = (await read_stdin()).replace(/\r?\n$/, "");
				if (password === "") {
					throw new UsageError("give the password on stdin");
				}
				const id = await create_user(sql, username, password);
				process.stderr.write(`made user ${username}, id ${id}\n`);
				break;
			}
			case "import-twitter": {
				if (args[0] === undefined) {
					throw new UsageError("missing ARCHIVE");
				}
				const report = await import_archive(sql, await owner_of(sql, options), read_archive(args[0]));
				process.stdout.write(JSON.stringify(report) + "\n");
				break;
			}
			case "import-gist": {
				const id = gist_id(args[0] ?? "");
				if (id === null) {
					throw new UsageError("GIST should be a gist's URL or id");
				}
				const owner = await owner_of(sql, options);
				const report = await import_gist(sql, owner, await fetch_gist(id, process.env["GITHUB_TOKEN"]));
				process.stdout.write(JSON.stringify(report) + "\n");
				break;
			}
			default:
				throw new UsageError(`no command ${JSON.stringify(command)}`);
		}
	} finally {
		await sql.end();
	}
}

const OPTIONS = {
	json:          { type: "boolean", default: false },
	user:          { type: "string" },
	agent:         { type: "string" },
	limit:         { type: "string" },
	"reply-to":    { type: "string" },
	format:        { type: "string" },
	"if-revision": { type: "string" },
	to:            { type: "string" },
	detach:        { type: "boolean", default: false },
	help:          { type: "boolean", short: "h", default: false },
} as const;

/**
 * @param argv the arguments after the script
 * @returns the same, with pkm's options first and everything else after a
 *          "--", so that a search's "-excluded" words stay words; an option
 *          is --name, --name=value, or -h
 * @throws UsageError for an option without its value
 */
function options_first(argv: string[]): string[] {
	const options: string[] = [];
	const rest: string[] = [];
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i]!;
		const name = arg.startsWith("--") ? arg.slice(2).split("=")[0]! : arg === "-h" ? "help" : null;
		const option = Object.entries(OPTIONS).find(([n]) => n === name);
		if (arg === "--") {
			rest.push(...argv.slice(i + 1));
			break;
		} else if (option === undefined) {
			rest.push(arg);
		} else {
			options.push(arg);
			if (option[1].type === "string" && !arg.includes("=")) {
				const value = argv[++i];
				if (value === undefined) {
					throw new UsageError(`${arg} needs a value`);
				}
				options.push(value);
			}
		}
	}
	return [...options, "--", ...rest];
}

async function main(): Promise<void> {
	// Stop quietly when the reader goes away, as `pkm recent | head` does
	process.stdout.on("error", (error: NodeJS.ErrnoException) => {
		if (error.code !== "EPIPE") {
			throw error;
		}
		process.exit(0);
	});
	// Logs go to stderr, so that stdout is only what was asked for
	await configure({
		sinks:   { stderr: getStreamSink(Writable.toWeb(process.stderr)) },
		loggers: [
			{ category: "pkm", lowestLevel: process.env["PKM_VERBOSE"] ? "info" : "warning", sinks: ["stderr"] },
			{ category: "postgres", lowestLevel: process.env["PKM_VERBOSE"] ? "info" : "warning", sinks: ["stderr"] },
			{ category: ["logtape", "meta"], lowestLevel: "warning", sinks: ["stderr"] },
		],
	});
	try {
		const { values, positionals } = parseArgs({ args: options_first(process.argv.slice(2)), allowPositionals: true, options: OPTIONS });
		const [command, ...args] = positionals;
		if (command === undefined || command === "help" || values.help) {
			process.stdout.write(USAGE + "\n");
			return;
		}
		await run(command, args, values);
	} catch (error) {
		if (error instanceof UsageError) {
			process.stderr.write(`pkm: ${error.message}\n\n${USAGE}\n`);
			process.exitCode = 2;
		} else if (error instanceof NoteNotFoundError || error instanceof RevisionConflictError
			|| error instanceof ThreadCycleError || error instanceof EmptyNoteError) {
			process.stderr.write(`pkm: ${error.message}\n`);
			process.exitCode = 1;
		} else {
			throw error;
		}
	}
}

await main();
