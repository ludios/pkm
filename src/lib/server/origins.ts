// Model-output: Claude Opus 5.5

/**
 * @returns the origins in PKM_ORIGINS, a comma-separated list such as
 *          "https://pkm.example.org,http://xclank:3000", at which a note's URL
 *          is a note here; the first is the one to make URLs with
 * @throws if one isn't an origin
 */
export function configured_origins(): string[] {
	const list = (process.env["PKM_ORIGINS"] ?? "").split(",").map((s) => s.trim()).filter((s) => s !== "");
	for (const origin of list) {
		if (!URL.canParse(origin) || new URL(origin).origin !== origin) {
			throw new Error(`PKM_ORIGINS has ${JSON.stringify(origin)}, which isn't an origin such as https://pkm.example.org`);
		}
	}
	return list;
}
