// Model-output: Claude Opus 5.5

/** What a search asks for: notes containing every `include` and no `exclude`, written from `from` until `until` */
export interface SearchQuery {
	/** Substrings which must all appear, compared case-insensitively */
	include: string[];
	/** Substrings which must not appear, compared case-insensitively */
	exclude: string[];
	/** The earliest birth_time, as an ISO 8601 UTC date, or null for any */
	from:    string | null;
	/** The birth_time which notes must be earlier than, as an ISO 8601 UTC date, or null for any */
	until:   string | null;
}

// A term: an optional '-', then a "quoted phrase" (whose closing quote may be
// missing while it's being typed) or a run of non-space characters.
const TERM = /(-?)(?:"([^"]*)"?|(\S+))/g;

// before:, after:, or during: a year, a month, or a day
const DATE_TERM = /^(before|after|during):(\d{4})(?:-(\d\d)(?:-(\d\d))?)?$/;

/**
 * @param year  a year as written, e.g. 50 for the year 50
 * @param month 0 for January, as JavaScript counts; 12 is next January
 * @param day   1 for the first day; one past the month's last is the next month's first
 * @returns midnight UTC at the start of the day; unlike Date.UTC, it doesn't
 *          take years 0 to 99 for 1900 to 1999
 */
function utc(year: number, month: number, day: number): Date {
	const date = new Date(0);
	date.setUTCFullYear(year, month, day);
	return date;
}

/**
 * @returns the UTC dates on which the year, month, or day which `match` names
 *          begins and after which it ends, as ISO 8601, the end null if it
 *          would be in the year 10000; null if there's no such date
 */
function period(match: RegExpExecArray): [string, string | null] | null {
	const year = Number(match[2]);
	const month = match[3] === undefined ? null : Number(match[3]) - 1;
	const day = match[4] === undefined ? null : Number(match[4]);
	if (year < 1) {
		return null;
	}
	const start = utc(year, month ?? 0, day ?? 1);
	if (start.getUTCMonth() !== (month ?? 0) || start.getUTCDate() !== (day ?? 1)) {
		return null;
	}
	let end: Date;
	if (month === null) {
		end = utc(year + 1, 0, 1);
	} else if (day === null) {
		end = utc(year, month + 1, 1);
	} else {
		end = utc(year, month, day + 1);
	}
	return [start.toISOString().slice(0, 10), end.getUTCFullYear() > 9999 ? null : end.toISOString().slice(0, 10)];
}

/**
 * Parse what was typed into the search box. Words separated by spaces must
 * all appear; `"a phrase"` keeps its spaces; a leading `-` excludes the word
 * or phrase. A lone `-` or `""` is ignored. `before:2024`, `after:2024-03`,
 * and `during:2024-03-15` limit when the notes were written, in UTC: before
 * the period began, after it ended, or within it.
 *
 * @param text the query as typed
 */
export function parse_query(text: string): SearchQuery {
	const query: SearchQuery = { include: [], exclude: [], from: null, until: null };
	for (const match of text.matchAll(TERM)) {
		const [, minus, phrase, word] = match;
		const term = phrase ?? word ?? "";
		// A lone '-' is most likely the start of an exclusion being typed.
		if (term === "" || (minus === "" && word === "-")) {
			continue;
		}
		const date = minus === "" && word !== undefined ? DATE_TERM.exec(word) : null;
		const bounds = date === null ? null : period(date);
		// after: and during: need the period's end, which PostgreSQL can't take past 9999
		if (date !== null && bounds !== null && (date[1] === "before" || bounds[1] !== null)) {
			const [start, end] = bounds;
			const [from, until] = date[1] === "before" ? [null, start] : date[1] === "after" ? [end, null] : [start, end];
			if (from !== null && (query.from === null || from > query.from)) {
				query.from = from;
			}
			if (until !== null && (query.until === null || until < query.until)) {
				query.until = until;
			}
			continue;
		}
		(minus === "-" ? query.exclude : query.include).push(term);
	}
	return query;
}

/** @returns whether the query asks for nothing, and so matches every note */
export function is_empty(query: SearchQuery): boolean {
	return query.include.length === 0 && query.exclude.length === 0 && query.from === null && query.until === null;
}

/**
 * @returns `text` lowercased one character for one, as PostgreSQL's ILIKE
 *          compares: İ becomes i, where toLowerCase makes it i and a dot
 */
function fold(text: string): string {
	let folded = "";
	for (const c of text) {
		const lower = c.toLowerCase().codePointAt(0);
		folded += lower === undefined ? c : String.fromCodePoint(lower);
	}
	return folded;
}

/**
 * @param note a note's body and birth_time
 * @returns whether the query matches it, as the server's search would,
 *          comparing case-insensitively
 */
export function matches(query: SearchQuery, note: { body: string; birth_time: string }): boolean {
	const body = fold(note.body);
	const time = new Date(note.birth_time).getTime();
	return query.include.every((t) => body.includes(fold(t)))
		&& !query.exclude.some((t) => body.includes(fold(t)))
		&& (query.from === null || time >= Date.parse(query.from))
		&& (query.until === null || time < Date.parse(query.until));
}

/**
 * @param term a substring to find
 * @returns a LIKE pattern which matches any text containing `term`, with
 *          LIKE's special characters escaped by the default escape, backslash
 */
export function like_pattern(term: string): string {
	return "%" + term.replace(/[\\%_]/g, (c) => "\\" + c) + "%";
}
