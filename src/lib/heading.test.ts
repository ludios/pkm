import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { TODO_STATES, render_entry, todo_state, with_todo_state } from "./heading.ts";
import type { Format } from "./note.ts";
import { render_body, type RenderContext, type Segment } from "./render.ts";

const ctx: RenderContext = { origins: ["https://pkm.example"], tweet_notes: {} };
const NOTE = "https://pkm.example/n/5";

/** @returns the segments as one string, an embed as the note's id in brackets */
function flat(segments: Segment[]): string {
	return segments.map((s) => s.kind === "html" ? s.html.trim() : `[${s.note_id}]`).join("");
}

/** @returns the parts of an entry, its text as `flat` gives it */
function parts(body: string, format: Format = "markdown"): [state: string | null, heading: string, text: string] {
	const { state, heading, text } = render_entry(body, format, ctx);
	return [state, heading, flat(text)];
}

/** @returns the words which some HTML shows */
function words(html: string): string[] {
	return html.replace(/<[^>]*>/g, " ").split(/\s+/).filter((w) => w !== "");
}

/** Bodies made of lines of every kind which markdown treats differently */
const any_body = fc.array(fc.constantFrom(
	"plain words", "more *emphasis* here", "*opens", "closes*", "# A heading", "## TODO Another", "TODO", "TODO write", "DONE", "CANCELED it", "TODOs",
	"- an item", "2. two", "> a quote", "```", "    indented", "---", "===", "", "", "a | b", "--- | ---", NOTE, `see ${NOTE}`, "[a]: https://b.example", "[a](https://b.example) link", "`code", "span`", "#", "\\- not an item", "  spaced",
), { minLength: 1, maxLength: 6 }).map((lines) => lines.join("\n")).filter((body) => body.trim() !== "");

describe("render_entry", () => {
	it("splits off the first line of a paragraph, or a # heading", () => {
		expect(parts("Buy *seeds*")).toEqual([null, "Buy <em>seeds</em>", ""]);
		expect(parts("Buy seeds\nand soil\n\n- beans")).toEqual([null, "Buy seeds", "<p>and soil</p>\n<ul>\n<li>beans</li>\n</ul>"]);
		expect(parts("\n# Plan\nand soil")).toEqual([null, "Plan", "<p>and soil</p>"]);
	});

	it("takes the excerpt for the heading when the first line can't stand alone, and the whole body for the text", () => {
		expect(parts("- beans\n- peas")).toEqual([null, "beans", "<ul>\n<li>beans</li>\n<li>peas</li>\n</ul>"]);
		expect(parts("*all of\nthis* <3")).toEqual([null, "*all of", "<p><em>all of<br>\nthis</em> &lt;3</p>"]);
		expect(parts("Set\n---")).toEqual([null, "Set", "<h2>Set</h2>"]);
		expect(parts(NOTE)).toEqual([null, NOTE, "[5]"]);
	});

	it("doesn't take the second line for a list or a rule which only the first kept it from being", () => {
		// "2." can't begin a list right after a paragraph's line
		expect(parts("Rooms\n2. bed")).toEqual([null, "Rooms", "<p>2. bed</p>"]);
	});

	it("takes the state out of the heading, wherever it stands", () => {
		expect(parts("TODO Buy seeds")).toEqual(["TODO", "Buy seeds", ""]);
		expect(parts("# DONE Plan")).toEqual(["DONE", "Plan", ""]);
		expect(parts("CANCELED\nthe trip")).toEqual(["CANCELED", "", "<p>the trip</p>"]);
		expect(parts("TODO\n\n- beans\n- peas")).toEqual(["TODO", "beans", "<ul>\n<li>beans</li>\n<li>peas</li>\n</ul>"]);
		expect(parts(`TODO\n\n${NOTE}`)).toEqual(["TODO", NOTE, "[5]"]);
		expect(parts("# TODO\n\nmore")).toEqual(["TODO", "", "<p>more</p>"]);
		expect(parts("TODOs")).toEqual([null, "TODOs", ""]);
		expect(parts("*TODO* it")).toEqual([null, "<em>TODO</em> it", ""]);
	});

	it("splits a text note at its lines, and embeds the note which its last line ends with", () => {
		expect(parts("one <b>\n\ntwo", "text")).toEqual([null, "one &lt;b&gt;", `<div class="text">two</div>`]);
		expect(parts(`look ${NOTE}`, "text")).toEqual([null, "look", "[5]"]);
		expect(parts(`look ${NOTE}\nmore`, "text")).toEqual([null, `look <a href="/n/5">${NOTE}</a>`, `<div class="text">more</div>`]);
		expect(parts(`TODO ${NOTE}`, "text")).toEqual(["TODO", "", "[5]"]);
		expect(parts(NOTE, "text")).toEqual([null, NOTE, "[5]"]);
	});

	it("shows in the heading and the text everything which the whole body shows", async () => {
		await fc.assert(fc.property(any_body, (body) => {
			const { state, heading, text } = render_entry(body, "markdown", ctx);
			const shown = new Set(words(`${state ?? ""} ${heading} ${flat(text)}`));
			expect(words(flat(render_body(body, "markdown", ctx))).filter((w) => !shown.has(w))).toEqual([]);
		}), { numRuns: 2000 });
	});
});

describe("with_todo_state", () => {
	it("puts the state first in the heading, or replaces it, or takes it out", () => {
		expect(with_todo_state("Buy seeds\nsoon", "markdown", ctx, "TODO")).toBe("TODO Buy seeds\nsoon");
		expect(with_todo_state("TODO Buy seeds", "markdown", ctx, "DONE")).toBe("DONE Buy seeds");
		expect(with_todo_state("DONE Buy seeds", "markdown", ctx, null)).toBe("Buy seeds");
		expect(with_todo_state("# Plan the trip", "markdown", ctx, "TODO")).toBe("# TODO Plan the trip");
		expect(with_todo_state("TODO", "markdown", ctx, "DONE")).toBe("DONE");
	});

	it("gives the state a line of its own where the first line can't take it, and takes that line out again", () => {
		for (const body of ["- beans\n- peas", "```\ncode\n```", NOTE, "Set\n---", "a | b\n--- | ---\n1 | 2"]) {
			expect(with_todo_state(body, "markdown", ctx, "TODO")).toBe(`TODO\n\n${body}`);
			expect(with_todo_state(`TODO\n\n${body}`, "markdown", ctx, "DONE")).toBe(`DONE\n\n${body}`);
			expect(with_todo_state(`TODO\n\n${body}`, "markdown", ctx, null)).toBe(body);
		}
	});

	it("doesn't take the state out if nothing else would be left", () => {
		for (const body of ["TODO", "\nDONE  \n", "# TODO"]) {
			expect(with_todo_state(body, "markdown", ctx, null)).toBeNull();
		}
	});

	it("gives any body any state, and takes it out again", async () => {
		await fc.assert(fc.property(any_body, fc.constantFrom<Format>("markdown", "text"), fc.constantFrom(...TODO_STATES), (body, format, state) => {
			const marked = with_todo_state(body, format, ctx, state)!;
			expect(todo_state(marked, format, ctx)).toBe(state);
			fc.pre(todo_state(body, format, ctx) === null);
			expect(with_todo_state(marked, format, ctx, null)).toBe(body);
		}), { numRuns: 2000 });
	});
});
