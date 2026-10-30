// Model-output: Claude Opus 5.5

/**
 * @param next where the login page was asked to go afterwards
 * @returns `next`'s path, query, and fragment, if it's a URL on this site;
 *          otherwise "/". Browsers read "/\\evil.com" as another site's URL,
 *          and "/.//evil.com" becomes the path "//evil.com", which is one too.
 */
export function local_path(next: string | null): string {
	const base = "http://this.invalid";
	if (next === null || !URL.canParse(next, base)) {
		return "/";
	}
	const url = new URL(next, base);
	if (url.origin !== base || url.pathname.startsWith("//")) {
		return "/";
	}
	return url.pathname + url.search + url.hash;
}
