// Model-output: Claude Opus 5.5

// Imports a GitHub gist and its comments as a thread: the gist is the first
// note, and each comment continues the thread, as each did on GitHub.

import { getLogger } from "@logtape/logtape";
import { A } from "ayy";
import type postgres from "postgres";
import { like_pattern } from "../search_query.ts";

const log = getLogger(["pkm", "gist"]);

/** The parts of the GitHub API's gist which the import reads */
export interface Gist {
	html_url:    string;
	description: string | null;
	created_at:  string;
	owner:       { login: string } | null;
	files:       Record<string, { filename: string; content: string; truncated?: boolean; raw_url: string }>;
}

export interface GistComment {
	created_at: string;
	body:       string;
	user:       { login: string } | null;
}

/**
 * @param text a gist's URL, e.g. https://gist.github.com/someone/c5e71df6…, or its id;
 *             the oldest gists have short numeric ids, such as 220583
 * @returns the gist's id
 */
export function gist_id(text: string): string | null {
	return /^(?:https:\/\/gist\.github\.com\/(?:[\w-]+\/)?)?([0-9a-f]{1,40})\/?(?:#.*)?$/.exec(text.trim())?.[1] ?? null;
}

/**
 * @param path  e.g. "/gists/<id>"
 * @param token a GitHub token, or undefined to ask anonymously (60 requests an hour)
 */
async function github<T>(path: string, token: string | undefined): Promise<T> {
	const response = await fetch(`https://api.github.com${path}`, {
		headers: {
			accept: "application/vnd.github+json",
			...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
		},
	});
	if (!response.ok) {
		throw new Error(`GitHub said ${response.status} to ${path}: ${await response.text()}`);
	}
	return await response.json() as T;
}

/** Fetch a gist, the whole of each file, and every comment, oldest first */
export async function fetch_gist(id: string, token: string | undefined): Promise<{ gist: Gist; comments: GistComment[] }> {
	const gist = await github<Gist>(`/gists/${id}`, token);
	for (const file of Object.values(gist.files)) {
		// The API cuts a file's content at 1 MB
		if (file.truncated) {
			const response = await fetch(file.raw_url);
			if (!response.ok) {
				throw new Error(`GitHub said ${response.status} to ${file.raw_url}`);
			}
			file.content = await response.text();
		}
	}
	const comments: GistComment[] = [];
	for (let page = 1; ; page++) {
		const batch = await github<GistComment[]>(`/gists/${id}/comments?per_page=100&page=${page}`, token);
		comments.push(...batch);
		if (batch.length < 100) {
			break;
		}
	}
	return { gist, comments: comments.toSorted((a, b) => a.created_at.localeCompare(b.created_at)) };
}

/**
 * @returns the first note's markdown: the description, each file (a
 *          markdown file as itself, any other in a code block), and the
 *          gist's URL, by which a later import finds the thread
 */
export function gist_body(gist: Gist): string {
	const parts: string[] = [];
	if (gist.description) {
		parts.push(`**${gist.description}**`);
	}
	for (const file of Object.values(gist.files)) {
		if (/\.(md|markdown)$/i.test(file.filename)) {
			parts.push(file.content.trim());
		} else {
			const fence = "`".repeat(Math.max(3, ...[...file.content.matchAll(/`{3,}/g)].map((m) => m[0].length + 1)));
			parts.push(`${file.filename}\n\n${fence}\n${file.content.replace(/\n$/, "")}\n${fence}`);
		}
	}
	parts.push(gist.html_url);
	return parts.join("\n\n");
}

/** @returns a comment's markdown, saying who wrote it if not the gist's owner */
export function comment_body(comment: GistComment, owner: string | null): string {
	const author = comment.user?.login ?? null;
	return author === owner ? comment.body : `@${author ?? "ghost"} wrote:\n\n${comment.body}`;
}

export interface GistReport {
	/** The thread's first note */
	root_id:  number;
	imported: number;
	/** Comments which an earlier import brought in */
	already:  number;
}

/**
 * Import a gist as a thread, or continue the thread an earlier import of it
 * made with the comments written since. The thread's first note is the one
 * which has the gist's URL and was written at the gist's time, wherever it
 * was moved; new comments continue from the newest note below it. A comment
 * was imported before if any of the owner's notes, even one since moved or
 * deleted, was written at its time: GitHub gives times to the second, which
 * a note written here, with microseconds, all but never has. A tweet can,
 * so a note imported from one doesn't count.
 */
export async function import_gist(sql: postgres.Sql, owner_id: number, { gist, comments }: { gist: Gist; comments: GistComment[] }): Promise<GistReport> {
	return await sql.begin(async (tx) => {
		const [root] = await tx`
			SELECT id FROM pkm.notes
			WHERE owner_id = ${owner_id} AND birth_time = ${gist.created_at}::timestamptz AND body LIKE ${like_pattern(gist.html_url)}
			ORDER BY id LIMIT 1
		`;
		/** The times, in milliseconds, of the comments which an earlier import brought in, even with the gist's note since deleted */
		const imported_times = new Set<number>();
		const times = await tx`
			SELECT DISTINCT to_json(n.birth_time) #>> '{}' AS birth_time
			FROM pkm.notes_with_history AS n
			WHERE n.owner_id = ${owner_id} AND n.birth_time = ANY (${comments.map((c) => c.created_at)}::timestamptz[])
			AND NOT EXISTS (SELECT FROM pkm.tweets AS t WHERE t.owner_id = n.owner_id AND t.note_id = n.id)
		`;
		for (const row of times) {
			imported_times.add(Date.parse(row["birth_time"] as string));
		}

		let last_id: number;
		if (root === undefined) {
			const [row] = await tx`
				INSERT INTO pkm.notes (owner_id, birth_time, format, body)
				VALUES (${owner_id}, ${gist.created_at}, 'markdown', ${gist_body(gist)})
				RETURNING id
			`;
			last_id = row!["id"] as number;
		} else {
			const [newest] = await tx`
				WITH RECURSIVE below AS (
					SELECT id FROM pkm.notes WHERE id = ${root["id"] as number}
					UNION ALL
					SELECT n.id FROM pkm.notes AS n JOIN below ON n.parent_id = below.id
				)
				SELECT n.id FROM below JOIN pkm.notes AS n ON n.id = below.id
				ORDER BY n.birth_time DESC, n.id DESC LIMIT 1
			`;
			A(newest !== undefined, "the first note is below itself");
			last_id = newest["id"] as number;
		}
		const root_id = (root?.["id"] as number | undefined) ?? last_id;

		let imported = 0;
		let already = 0;
		for (const comment of comments) {
			if (imported_times.has(Date.parse(comment.created_at))) {
				already++;
				continue;
			}
			const [row] = await tx`
				INSERT INTO pkm.notes (owner_id, birth_time, parent_id, format, body)
				VALUES (${owner_id}, ${comment.created_at}, ${last_id}, 'markdown', ${comment_body(comment, gist.owner?.login ?? null)})
				RETURNING id
			`;
			last_id = row!["id"] as number;
			imported++;
		}
		log.info("imported {imported} comments of {url} into thread {root_id}", { imported, url: gist.html_url, root_id });
		return { root_id, imported, already };
	});
}
