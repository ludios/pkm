// Model-output: Claude Opus 5.5

// A note refers to another by containing its URL: the URL of its page here,
// or, for a note imported from Twitter, the tweet's URL there.

/** What a URL in a note refers to */
export type Ref =
	| { kind: "note";  id: number }
	| { kind: "tweet"; id: string };

const NOTE_PATH  = /^\/n\/([1-9][0-9]{0,8})\/?$/;
const TWEET_HOSTS = new Set(["twitter.com", "www.twitter.com", "mobile.twitter.com", "x.com", "www.x.com", "mobile.x.com"]);
// /<screen name>/status/<id>, also as /i/status/<id> and /i/web/status/<id>
const TWEET_PATH = /^\/(?:i\/web\/|i\/|[A-Za-z0-9_]{1,15}\/)status(?:es)?\/([1-9][0-9]{0,18})\/?$/;
/** Tweet ids are PostgreSQL bigints */
const MAX_TWEET_ID = 2n ** 63n - 1n;
// Candidates only: a URL in markdown link syntax ends at the parenthesis,
// and trailing punctuation is dropped by parse_ref's caller or ignored.
const URL_IN_TEXT = /https?:\/\/[^\s<>()"'[\]`]+/g;

/**
 * @param url     a URL found in a note
 * @param origins origins whose `/n/<id>` URLs are notes, e.g. "https://pkm.example.org"
 * @returns what the URL refers to, or null for any other URL
 */
export function parse_ref(url: string, origins: readonly string[]): Ref | null {
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return null;
	}
	if (origins.includes(parsed.origin)) {
		const match = NOTE_PATH.exec(parsed.pathname);
		if (match) {
			return { kind: "note", id: Number(match[1]) };
		}
	}
	if (TWEET_HOSTS.has(parsed.hostname)) {
		const match = TWEET_PATH.exec(parsed.pathname);
		if (match && BigInt(match[1]!) <= MAX_TWEET_ID) {
			return { kind: "tweet", id: match[1]! };
		}
	}
	return null;
}

/**
 * @param body    a note's body, in any format
 * @param origins as for `parse_ref`
 * @returns everything the body may refer to, each once, in order; a URL in a
 *          code block counts too, so this can include refs which render as code
 */
export function find_refs(body: string, origins: readonly string[]): Ref[] {
	const refs: Ref[] = [];
	const seen = new Set<string>();
	for (const [url] of body.matchAll(URL_IN_TEXT)) {
		const ref = parse_ref(url.replace(/[.,;:!?]+$/, ""), origins);
		if (ref === null) {
			continue;
		}
		const key = `${ref.kind}:${ref.id}`;
		if (!seen.has(key)) {
			seen.add(key);
			refs.push(ref);
		}
	}
	return refs;
}

/**
 * @param text what someone typed to name a note: its id, #id, or its URL at
 *             any origin, since it may be copied from another device's
 * @returns the note's id, or null if `text` names none
 */
export function parse_typed_note(text: string): number | null {
	const t = text.trim();
	const id = /^#?([1-9][0-9]{0,8})$/.exec(t);
	if (id) {
		return Number(id[1]);
	}
	if (!URL.canParse(t)) {
		return null;
	}
	const match = NOTE_PATH.exec(new URL(t).pathname);
	return match ? Number(match[1]) : null;
}

/**
 * @param origin an origin from PKM_ORIGINS or a request, e.g. "https://pkm.example.org"
 * @param id     a note's id
 * @returns the URL which another note uses to refer to the note
 */
export function note_url(origin: string, id: number): string {
	return `${origin}/n/${id}`;
}
