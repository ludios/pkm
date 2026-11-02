#!/usr/bin/env node

// Times the app's searches, similar notes, and quoted-by on a copy of the
// notes in the database which the libpq environment names, e.g. after
// `eval "$(scripts/dev-db.sh)"`. The copy is in a pg_tmp database with the
// schema as schema/ has it now, so that a change to the schema can be
// measured before it's applied anywhere. Prints each query's median time
// over a few rounds, and the scans by which it found notes by their bodies.
//
//	node scripts/bench-search.ts

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { A } from "ayy";
import type postgres from "postgres";
import { parse_query } from "#lib/search_query.ts";
import { connect } from "#lib/server/db.ts";
import { list_notes, quoted_by } from "#lib/server/notes.ts";
import { configured_origins } from "#lib/server/origins.ts";
import { distinctive_words, similar_notes } from "#lib/server/similar.ts";

const SCHEMA_DIR = fileURLToPath(new URL("../schema/", import.meta.url));

// Rounds of every query in turn, rather than one query many times over, so
// that PostgreSQL plans each the way it would among the app's other queries
const ROUNDS = 9;

// As typed into the search box: a word as it's typed, common and rare words,
// and terms without three letters or digits in a row, which an index of
// trigrams can't help with; "->" is quoted, as -> would exclude >
const SEARCHES = [
	"p", "po", "pos", "post", "postgres", "the", "http", "go", "py", '"->"', "rust", "bitcoin", "the rust", "postgres -mysql",
];

// Drafts for similar notes: one of distinctive words, one of everyday ones
const DRAFTS = [
	"Thinking about ephemeral databases for searching postgres with trigram indexes",
	"Something people were saying about the internet on twitter today",
];

// What to copy: the table and the columns to fill, and a query of the source
// for their values; no passwords (rather, a PHC string which the CHECK on
// hashed_password admits, and which no known password matches), nor more of
// tweets, gists, and comments than the queries read
const COPIES = [
	["pkm.users (id, username, hashed_password, creation_time)", "SELECT id, username, '$argon2id$v=19$m=8,t=1,p=1$AAAAAAAAAAA$AAAAAAAAAAA', creation_time FROM pkm.users"],
	["pkm.notes (id, owner_id, birth_time, parent_id, format, body, agent, delete_time)", "SELECT id, owner_id, birth_time, parent_id, format, body, agent, delete_time FROM pkm.notes"],
	["pkm.tweets (owner_id, id, note_id, tweet)", "SELECT owner_id, id, note_id, jsonb_build_object('id_str', id::text) FROM pkm.tweets"],
	["pkm.gists (owner_id, id, note_id, gist)", "SELECT owner_id, id, note_id, jsonb_build_object('id', id, 'html_url', html_url) FROM pkm.gists"],
	["pkm.gist_comments (owner_id, gist_id, id, note_id, comment)", "SELECT owner_id, gist_id, id, note_id, jsonb_build_object('id', id) FROM pkm.gist_comments"],
] as const;

// PostgreSQL's defaults rather than pg_tmp's, whose shared buffers are too
// few to keep the notes in, and which logs every statement
const PG_TMP_OPTIONS = "-c shared_buffers=128MB -c log_min_duration_statement=-1";

const PSQL = ["-X", "-q", "-v", "ON_ERROR_STOP=1"];

/** A query of the app's to time */
interface Case {
	label: string;
	run:   (sql: postgres.Sql) => Promise<unknown>;
}

/** A node of a plan, as auto_explain's JSON gives it */
interface PlanNode {
	"Node Type":            string;
	"Relation Name"?:       string;
	"Index Name"?:          string;
	"Parent Relationship"?: string;
	"Plans"?:               PlanNode[];
}

/**
 * Copy the rows which the queries look at, from the database which the libpq
 * environment names, into a new pg_tmp database with schema/ loaded, and
 * point the libpq environment at the copy instead, as tests/test_db.ts does,
 * so that connect() connects to it
 */
function use_copy(): void {
	const dir = mkdtempSync(join(tmpdir(), "bench-search-"));
	try {
		// All in one snapshot, so that the rows agree; and all before pg_tmp
		// starts, as it stops its database once no one is connected to it
		const exports = COPIES.flatMap(([, from], i) => ["-c", `\\copy (${from}) TO '${join(dir, String(i))}'`]);
		execFileSync("psql", [...PSQL, "-c", "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY", ...exports, "-c", "COMMIT"]);

		for (const name of Object.keys(process.env).filter((n) => n.startsWith("PG"))) {
			delete process.env[name];
		}
		// e.g. "postgresql:///test?host=%2Ftmp%2Fephemeralpg.Xha6ii"
		const url = execFileSync("pg_tmp", ["-o", PG_TMP_OPTIONS], { encoding: "utf8" }).trim();
		execFileSync("psql", [...PSQL, url, "-f", "extensions.sql", "-f", "schema.sql"], { cwd: SCHEMA_DIR, stdio: "pipe" });
		// The rows kept to the schema's rules where they came from, so they
		// needn't pass its triggers and foreign keys again
		const imports = COPIES.flatMap(([into], i) => ["-c", `\\copy ${into} FROM '${join(dir, String(i))}'`]);
		execFileSync("psql", [...PSQL, url, "-c", "SET session_replication_role = replica", ...imports, "-c", "VACUUM ANALYZE"]);

		const parsed = new URL(url);
		const host = parsed.searchParams.get("host");
		A(host, url);
		A.eq(parsed.pathname, "/test");
		Object.assign(process.env, { PGHOST: host, PGPORT: "5432", PGDATABASE: "test", PGUSER: userInfo().username });
	} finally {
		rmSync(dir, { recursive: true });
	}
}

/**
 * @returns the queries to time, for the owner with the most notes; quoted-by
 *          is for their newest note which was a tweet, so that it looks for
 *          both kinds of URL
 */
async function make_cases(sql: postgres.Sql): Promise<Case[]> {
	const [owner] = await sql`SELECT owner_id FROM pkm.notes GROUP BY owner_id ORDER BY count(*) DESC LIMIT 1`;
	A(owner, "the database has no notes");
	const owner_id = owner["owner_id"] as number;
	const [quoted] = await sql`
		SELECT n.id
		FROM pkm.notes AS n LEFT JOIN pkm.tweets AS t ON t.note_id = n.id
		WHERE n.owner_id = ${owner_id}
		ORDER BY t.note_id IS NULL, n.birth_time DESC, n.id DESC
		LIMIT 1
	`;
	A(quoted);
	const quoted_id = quoted["id"] as number;
	const origins = configured_origins();
	if (origins.length === 0) {
		process.stderr.write("bench-search: PKM_ORIGINS isn't set, so no note's URL is taken for a note, as the app takes its own origin's\n");
	}
	return [
		...SEARCHES.map((q) => ({
			label: `search ${q}`,
			run:   (s: postgres.Sql) => list_notes(s, owner_id, { query: parse_query(q), before: null, limit: 50, origins }),
		})),
		...DRAFTS.map((draft) => ({
			label: `similar ${distinctive_words(draft).join(" ")}`,
			run:   (s: postgres.Sql) => similar_notes(s, owner_id, draft),
		})),
		{ label: `quoted-by ${quoted_id}`, run: (s) => quoted_by(s, owner_id, quoted_id, origins) },
	];
}

/**
 * @returns the median of each case's times, in ms, over ROUNDS rounds of every case in turn
 */
async function median_times(sql: postgres.Sql, cases: readonly Case[]): Promise<number[]> {
	const times: number[][] = cases.map(() => []);
	for (let round = 0; round < ROUNDS; round++) {
		for (const [i, c] of cases.entries()) {
			const started = performance.now();
			await c.run(sql);
			times[i]?.push(performance.now() - started);
		}
	}
	return times.map((t) => t.toSorted((a, b) => a - b)[Math.floor(ROUNDS / 2)] ?? NaN);
}

/**
 * @returns the scans by which the plan finds its rows, outermost first, e.g.
 *          "Bitmap Index Scan (notes_body_trgm_index)"; not those of its
 *          subplans, such as the ones which look up more about each note
 */
function scans(node: PlanNode): string[] {
	const name = node["Index Name"] ?? node["Relation Name"];
	const own = node["Node Type"].endsWith(" Scan") ? [node["Node Type"] + (name === undefined ? "" : ` (${name})`)] : [];
	const children = (node.Plans ?? []).filter((child) => !["SubPlan", "InitPlan"].includes(child["Parent Relationship"] ?? ""));
	return [...own, ...children.flatMap(scans)];
}

/**
 * @param messages auto_explain's notices for the statements which a case ran,
 *                 e.g. "duration: 0.550 ms  plan:\n{...}"
 * @returns the scans in the plan of the slowest statement which matched notes'
 *          bodies with ILIKE or ~, rather than looked up more about the notes
 *          found; none if no statement did
 */
function body_scans(messages: readonly string[]): string[] {
	const statements = messages.map((message) => {
		const match = /^duration: ([\d.]+) ms {2}plan:\n/.exec(message);
		A(match, message);
		const explained = JSON.parse(message.slice(match[0].length)) as { "Query Text": string; "Plan": PlanNode };
		return { ms: Number(match[1]), text: explained["Query Text"], plan: explained.Plan };
	});
	const slowest = statements
		.filter((statement) => /\.body (NOT )?(ILIKE|~)/.test(statement.text))
		.reduce<(typeof statements)[number] | null>((a, b) => a === null || b.ms > a.ms ? b : a, null);
	return slowest === null ? [] : scans(slowest.plan);
}

/**
 * @param sql     a pool of one connection, which has had auto_explain loaded
 * @param notices where the pool puts the notices it gets
 * @returns for each case, the scans by which it found notes by their bodies, run
 *          once more as the connection's cached plans have it by now
 */
async function plan_scans(sql: postgres.Sql, notices: string[], cases: readonly Case[]): Promise<string[][]> {
	await sql`SET auto_explain.log_min_duration = 0`;
	const result = [];
	for (const c of cases) {
		notices.length = 0;
		await c.run(sql);
		result.push(body_scans(notices));
	}
	await sql`SET auto_explain.log_min_duration = -1`;
	return result;
}

async function main(): Promise<void> {
	use_copy();

	// One connection, as the app's queries for one request run one after
	// another, so that auto_explain sees the plans which it cached
	const notices: string[] = [];
	const sql = connect(1, (notice) => {
		notices.push(notice["message"] ?? "");
	});
	try {
		const [about] = await sql`
			SELECT
				(SELECT count(*) FROM pkm.notes) AS count,
				(SELECT string_agg(indexname, ', ' ORDER BY indexname) FROM pg_indexes WHERE schemaname = 'pkm' AND tablename = 'notes') AS indexes
		`;
		A(about);
		process.stdout.write(`${about["count"]} notes, indexed by ${about["indexes"]}\n\n`);

		await sql`LOAD 'auto_explain'`;
		await sql`SET auto_explain.log_format = 'json'`;
		await sql`SET auto_explain.log_level = 'notice'`;
		const cases = await make_cases(sql);
		const times = await median_times(sql, cases);
		const plans = await plan_scans(sql, notices, cases);
		const width = Math.max(...cases.map((c) => c.label.length));
		for (const [i, c] of cases.entries()) {
			process.stdout.write(`${c.label.padEnd(width)}  ${(times[i] ?? NaN).toFixed(2).padStart(7)} ms  ${(plans[i] ?? []).join(", ")}\n`);
		}
	} finally {
		await sql.end();
	}
}

await main();
