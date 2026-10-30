// Model-output: Claude Opus 5.5

// Marks a search's terms in a rendered note, leaving out embedded notes,
// which mark themselves.

const MARK_CLASS = "hl";

/**
 * @param node a node under `root`
 * @returns whether it's in a note which `root`'s note embeds, which marks itself
 */
function in_embed(root: HTMLElement, node: Node): boolean {
	const embed = node.parentElement?.closest(".embed");
	// root may itself be inside an embed; only an embed within root counts
	return embed !== null && embed !== undefined && root.contains(embed);
}

/** Remove the marks which `highlight` added under `root`, but not in its embeds */
function unhighlight(root: HTMLElement): void {
	for (const mark of root.querySelectorAll(`mark.${MARK_CLASS}`)) {
		const parent = mark.parentNode;
		if (!in_embed(root, mark)) {
			mark.replaceWith(...mark.childNodes);
			// So that a longer term can match across where the mark was
			parent?.normalize();
		}
	}
}

/**
 * @param terms what a search must find
 * @returns a regex which finds any of them, case-insensitively, preferring the longest
 */
export function terms_regex(terms: readonly string[]): RegExp | null {
	const sorted = terms.filter((t) => t !== "").toSorted((a, b) => b.length - a.length);
	return sorted.length === 0 ? null : new RegExp(sorted.map((t) => RegExp.escape(t)).join("|"), "giu");
}

/**
 * Mark every occurrence of `terms` in the text under `root`, case-insensitively,
 * except under an element with class "embed".
 *
 * @param terms what a search must find; [] only removes earlier marks
 */
export function highlight(root: HTMLElement, terms: readonly string[]): void {
	unhighlight(root);
	const regex = terms_regex(terms);
	if (regex === null) {
		return;
	}
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
		acceptNode: (node) => in_embed(root, node) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
	});
	const nodes: Text[] = [];
	for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
		nodes.push(node as Text);
	}
	for (const node of nodes) {
		const matches = [...node.data.matchAll(regex)];
		// From the end, so that splitting doesn't move the matches before it
		for (const found of matches.toReversed()) {
			const match = node.splitText(found.index);
			match.splitText(found[0].length);
			const mark = document.createElement("mark");
			mark.className = MARK_CLASS;
			match.replaceWith(mark);
			mark.append(match);
		}
	}
}
