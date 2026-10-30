// Model-output: Claude Opus 5.5

// Marks a search's terms in a rendered note, leaving out embedded notes,
// which mark themselves.

const MARK_CLASS = "hl";

/** Remove the marks which `highlight` added under `root` */
function unhighlight(root: HTMLElement): void {
	for (const mark of root.querySelectorAll(`mark.${MARK_CLASS}`)) {
		mark.replaceWith(...mark.childNodes);
	}
	root.normalize();
}

/**
 * @param text  a text node's text
 * @param terms lowercased terms
 * @returns where each match starts and ends, in order, without overlaps
 */
export function find_matches(text: string, terms: readonly string[]): [number, number][] {
	const lower = text.toLowerCase();
	const matches: [number, number][] = [];
	let at = 0;
	for (;;) {
		let best: [number, number] | null = null;
		for (const term of terms) {
			const i = lower.indexOf(term, at);
			if (i !== -1 && (best === null || i < best[0] || (i === best[0] && i + term.length > best[1]))) {
				best = [i, i + term.length];
			}
		}
		if (best === null) {
			return matches;
		}
		matches.push(best);
		at = best[1];
	}
}

/**
 * Mark every occurrence of `terms` in the text under `root`, case-insensitively,
 * except under an element with class "embed".
 *
 * @param terms what a search must find; [] only removes earlier marks
 */
export function highlight(root: HTMLElement, terms: readonly string[]): void {
	unhighlight(root);
	const lowered = terms.map((t) => t.toLowerCase()).filter((t) => t !== "");
	if (lowered.length === 0) {
		return;
	}
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
		acceptNode: (node) => {
			// root may itself be inside an embed; only an embed within root is skipped
			const embed = node.parentElement?.closest(".embed");
			return embed && root.contains(embed) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
		},
	});
	const nodes: Text[] = [];
	for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
		nodes.push(node as Text);
	}
	for (const node of nodes) {
		const matches = find_matches(node.data, lowered);
		// From the end, so that splitting doesn't move the matches before it
		for (const [start, end] of matches.toReversed()) {
			const match = node.splitText(start);
			match.splitText(end - start);
			const mark = document.createElement("mark");
			mark.className = MARK_CLASS;
			match.replaceWith(mark);
			mark.append(match);
		}
	}
}
