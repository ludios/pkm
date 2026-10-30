// Model-output: Claude Opus 5.5

/** What a search asks for: notes containing every `include` and no `exclude` */
export interface SearchQuery {
	/** Substrings which must all appear, compared case-insensitively */
	include: string[];
	/** Substrings which must not appear, compared case-insensitively */
	exclude: string[];
}

// A term: an optional '-', then a "quoted phrase" (whose closing quote may be
// missing while it's being typed) or a run of non-space characters.
const TERM = /(-?)(?:"([^"]*)"?|(\S+))/g;

/**
 * Parse what was typed into the search box. Words separated by spaces must
 * all appear; `"a phrase"` keeps its spaces; a leading `-` excludes the word
 * or phrase. A lone `-` or `""` is ignored.
 *
 * @param text the query as typed
 */
export function parse_query(text: string): SearchQuery {
	const query: SearchQuery = { include: [], exclude: [] };
	for (const match of text.matchAll(TERM)) {
		const [, minus, phrase, word] = match;
		const term = phrase ?? word ?? "";
		// A lone '-' is most likely the start of an exclusion being typed.
		if (term === "" || (minus === "" && word === "-")) {
			continue;
		}
		(minus === "-" ? query.exclude : query.include).push(term);
	}
	return query;
}

/** @returns whether the query asks for nothing, and so matches every note */
export function is_empty(query: SearchQuery): boolean {
	return query.include.length === 0 && query.exclude.length === 0;
}

/**
 * @param body a note's body
 * @returns whether the query matches it, as the server's search would,
 *          comparing case-insensitively
 */
export function matches(query: SearchQuery, body: string): boolean {
	const lower = body.toLowerCase();
	return query.include.every((t) => lower.includes(t.toLowerCase())) && !query.exclude.some((t) => lower.includes(t.toLowerCase()));
}

/**
 * @param term a substring to find
 * @returns a LIKE pattern which matches any text containing `term`, with
 *          LIKE's special characters escaped by the default escape, backslash
 */
export function like_pattern(term: string): string {
	return "%" + term.replace(/[\\%_]/g, (c) => "\\" + c) + "%";
}
