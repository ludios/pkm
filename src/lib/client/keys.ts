// Model-output: Claude Opus 5.5

/** The name of the key held with Enter to post, or with K to search: ⌘ on Apple's systems, Ctrl elsewhere */
export const mod_key = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";

/**
 * @returns whether the key belongs to an input method composing text, as
 *          Enter does when it chooses a candidate; Safari says so only with
 *          the keyCode of 229, which is deprecated elsewhere
 */
export function is_composing(event: KeyboardEvent): boolean {
	return event.isComposing || event.keyCode === 229;
}
