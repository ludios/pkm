// Model-output: Claude Opus 5.5

// "[[" in a composer, then some words, looks for a note to refer to.

/** Where a "[[" being typed starts, and what follows it */
export interface PickerQuery {
	/** The index of the first "[" */
	start: number;
	/** What's typed after "[[", up to the caret */
	query: string;
	/** Whether the "[[" starts its line, so that the note's URL gets the line to itself */
	line_start: boolean;
}

/**
 * @param text  a composer's text
 * @param caret where the caret is in it
 * @returns the "[[" which the caret is in, if any: on the caret's line, with
 *          no "]" or second "[[" after it, and at most 60 characters long
 */
export function picker_query(text: string, caret: number): PickerQuery | null {
	const before = text.slice(0, caret);
	const match = /\[\[([^[\]\n]{0,60})$/.exec(before);
	if (match === null) {
		return null;
	}
	const start = match.index;
	return { start, query: match[1]!, line_start: start === 0 || before[start - 1] === "\n" };
}

/**
 * @param caret  where the caret is
 * @param picked what `picker_query` found for the text as it is
 * @returns whether the caret is within the "[[" and its query, so that the
 *          query stays what was searched for
 */
export function caret_in_query(caret: number, picked: PickerQuery): boolean {
	return caret >= picked.start + 2 && caret <= picked.start + 2 + picked.query.length;
}

/**
 * @param text   a composer's text
 * @param picked what `picker_query` found, and the choices were searched for
 * @param url    the chosen note's URL
 * @returns the text with "[[" and the query replaced by the URL, which gets a
 *          line of its own if the "[[" started one, and where the caret goes
 *          after it; null if the text there is no longer "[[" and the query
 */
export function insert_picked(text: string, picked: PickerQuery, url: string): { text: string; caret: number } | null {
	const end = picked.start + 2 + picked.query.length;
	if (text.slice(picked.start, end) !== "[[" + picked.query) {
		return null;
	}
	const before = text.slice(0, picked.start);
	const after = text.slice(end);
	const inserted = picked.line_start && !after.startsWith("\n") ? url + "\n" : url;
	return { text: before + inserted + after, caret: before.length + inserted.length };
}
