// Model-output: Claude Opus 5.5

// Imports the tweets from an archive which Twitter made of an account: each
// tweet becomes a note, kept beside it in pkm.tweets.

import { getLogger } from "@logtape/logtape";
import { A } from "ayy";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type postgres from "postgres";

const log = getLogger(["pkm", "twitter"]);

/** The parts of a tweet object in data/tweets.js which the import reads */
export interface Tweet {
	id_str:      string;
	created_at:  string;
	full_text:   string;
	in_reply_to_status_id_str?: string;
	in_reply_to_user_id_str?:   string;
	in_reply_to_screen_name?:   string;
	entities: {
		urls?:  { url: string; expanded_url: string }[];
		media?: { url: string }[];
	};
	extended_entities?: {
		media?: { url: string; type: string; media_url_https: string; expanded_url: string }[];
	};
}

/** What an archive holds for the import */
export interface Archive {
	/** The account's id, to tell replies to itself from replies to others */
	account_id: string;
	tweets:     Tweet[];
}

/**
 * @param js a file from an archive's data/, e.g. `window.YTD.tweets.part0 = [ ... ]`
 * @returns the JSON array it assigns
 */
export function parse_archive_js(js: string): unknown[] {
	const start = js.indexOf("=");
	A.gte(start, 0);
	const value: unknown = JSON.parse(js.slice(start + 1));
	A(Array.isArray(value), "an archive's data file assigns an array");
	return value;
}

// A big account's tweets are split into tweets.js, tweets-part1.js, and so on
const TWEETS_FILE = /^tweets(?:-part\d+)?\.js$/;

/**
 * @param path an archive's .zip, the directory it unzips to, or that directory's data/
 */
export function read_archive(path: string): Archive {
	let read: (name: string) => string;
	let names: string[];
	if (path.endsWith(".zip")) {
		read = (name) => execFileSync("unzip", ["-p", path, `data/${name}`], { encoding: "utf8", maxBuffer: 1 << 30 });
		names = execFileSync("unzip", ["-Z1", path], { encoding: "utf8", maxBuffer: 1 << 26 })
			.split("\n").filter((n) => n.startsWith("data/") && !n.slice(5).includes("/")).map((n) => n.slice(5));
	} else {
		const dir = existsSync(join(path, "data", "account.js")) ? join(path, "data") : path;
		read = (name) => readFileSync(join(dir, name), "utf8");
		names = readdirSync(dir);
	}
	const [account] = parse_archive_js(read("account.js")) as { account: { accountId: string } }[];
	A(account !== undefined, "account.js names the account");
	const parts = names.filter((n) => TWEETS_FILE.test(n));
	A.gte(parts.length, 1);
	const tweets = parts.flatMap((name) => (parse_archive_js(read(name)) as { tweet: Tweet }[]).map((t) => t.tweet));
	log.info("read {count} tweets from {parts}", { count: tweets.length, parts });
	return { account_id: account.account.accountId, tweets };
}

/** @returns the tweet's time, from its created_at, e.g. "Sat May 13 21:29:46 +0000 2023" */
export function tweet_time(tweet: Tweet): Date {
	const time = new Date(tweet.created_at);
	A(!Number.isNaN(time.getTime()), tweet.created_at);
	return time;
}

/** @returns a URL of a tweet, which works whatever its author's screen name is now */
function tweet_url(screen_name: string | undefined, id: string): string {
	return `https://x.com/${screen_name ?? "i"}/status/${id}`;
}

/**
 * @param tweet           a tweet from the archive
 * @param parent_imported whether the tweet it replies to, if any, is one of the account's which became a note
 * @returns the note's body: the tweet's text with its t.co links expanded, its
 *          photos as their images' URLs, and HTML's entities decoded; a reply to
 *          a tweet which isn't a note starts with that tweet's URL
 */
export function tweet_body(tweet: Tweet, parent_imported: boolean): string {
	let text = tweet.full_text;
	for (const url of tweet.entities.urls ?? []) {
		text = text.replaceAll(url.url, url.expanded_url);
	}
	// All of a tweet's media share one t.co link, at the end of its text
	const media = tweet.extended_entities?.media ?? [];
	if (media.length > 0) {
		const links = media.map((m) => m.type === "photo" ? m.media_url_https : m.expanded_url);
		const tco = media[0]!.url;
		text = text.includes(tco)
			? text.replace(new RegExp(`\\s*${RegExp.escape(tco)}`), "\n" + links.join("\n"))
			: text + "\n" + links.join("\n");
	}
	// Twitter escapes only these three; &amp; goes last, so that "&amp;lt;" stays "&lt;"
	text = text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
	const parent = tweet.in_reply_to_status_id_str;
	if (parent !== undefined && !parent_imported) {
		text = tweet_url(tweet.in_reply_to_screen_name, parent) + "\n" + text;
	}
	return text.trim();
}

/** What an import did */
export interface ImportReport {
	imported:       number;
	/** Tweets which an earlier import brought in, or whose note was deleted since */
	already:        number;
	/** Imported replies to the account's own tweets, now replies to their notes */
	threaded:       number;
	/** Imported replies to tweets which aren't notes, which now start with the tweet's URL */
	replies_linked: number;
}

/**
 * Import an archive's tweets as the owner's notes, oldest first, in one
 * transaction, skipping the tweets already imported.
 */
export async function import_archive(sql: postgres.Sql, owner_id: number, archive: Archive): Promise<ImportReport> {
	const tweets = archive.tweets.toSorted((a, b) => {
		const by_time = tweet_time(a).getTime() - tweet_time(b).getTime();
		return by_time !== 0 ? by_time : BigInt(a.id_str) < BigInt(b.id_str) ? -1 : 1;
	});
	const report: ImportReport = { imported: 0, already: 0, threaded: 0, replies_linked: 0 };
	await sql.begin(async (tx) => {
		/** The note of each tweet imported, now or before, even if deleted; null if that note's row was removed */
		const note_of = new Map<string, number | null>();
		for (const row of await tx`SELECT id::text, note_id FROM pkm.tweets WHERE owner_id = ${owner_id}`) {
			note_of.set(row["id"] as string, row["note_id"] as number | null);
		}
		for (const tweet of tweets) {
			if (note_of.has(tweet.id_str)) {
				report.already++;
				continue;
			}
			const parent = tweet.in_reply_to_status_id_str;
			const parent_id = parent !== undefined && tweet.in_reply_to_user_id_str === archive.account_id ? note_of.get(parent) ?? null : null;
			const [row] = await tx`
				INSERT INTO pkm.notes (owner_id, birth_time, parent_id, format, body)
				VALUES (${owner_id}, ${tweet_time(tweet)}, ${parent_id}, 'text', ${tweet_body(tweet, parent_id !== null)})
				RETURNING id
			`;
			const note_id = row!["id"] as number;
			await tx`
				INSERT INTO pkm.tweets (owner_id, id, note_id, tweet)
				VALUES (${owner_id}, ${tweet.id_str}, ${note_id}, ${tx.json(tweet as unknown as postgres.JSONValue)})
			`;
			note_of.set(tweet.id_str, note_id);
			report.imported++;
			if (parent_id !== null) {
				report.threaded++;
			} else if (parent !== undefined) {
				report.replies_linked++;
			}
			if (report.imported % 2000 === 0) {
				log.info("imported {count} tweets", { count: report.imported });
			}
		}
	});
	log.info("imported {imported} tweets, skipped {already} imported before", { ...report });
	return report;
}
