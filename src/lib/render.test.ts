import { describe, expect, it } from "vitest";
import { type RenderContext, render_body } from "./render.ts";

const ctx: RenderContext = {
	origins:     ["https://pkm.example.org"],
	tweet_notes: { "1207732523716902912": 5 },
};

/** @returns the HTML of the segments, with EMBED <id> for each transcluded note */
function flat(body: string, format: "markdown" | "text" | "html" = "markdown"): string {
	return render_body(body, format, ctx).map((s) => s.kind === "html" ? s.html : `EMBED ${s.note_id}\n`).join("");
}

describe("render_body, markdown", () => {
	it("escapes raw HTML and breaks lines at single newlines", () => {
		expect(flat("a <script>x</script>\nb")).toBe("<p>a &lt;script&gt;x&lt;/script&gt;<br>\nb</p>\n");
	});

	it("links only URLs with a scheme, opening them in a new tab", () => {
		expect(flat("//example.com/a")).toBe("<p>//example.com/a</p>\n");
		expect(flat("see https://example.com/a and foo.ts")).toBe(
			'<p>see <a href="https://example.com/a" target="_blank" rel="noopener noreferrer">https://example.com/a</a> and foo.ts</p>\n',
		);
	});

	it("transcludes a note whose URL is on a line of its own, splitting the paragraph", () => {
		expect(render_body("before\nhttps://pkm.example.org/n/3\nafter", "markdown", ctx)).toEqual([
			{ kind: "html", html: "<p>before</p>\n" },
			{ kind: "embed", note_id: 3, url: "https://pkm.example.org/n/3" },
			{ kind: "html", html: "<p>after</p>\n" },
		]);
	});

	it("keeps the line breaks among the lines on either side of a transcluded note", () => {
		expect(flat("one\ntwo\nhttps://pkm.example.org/n/3\nthree\nfour")).toBe("<p>one<br>\ntwo</p>\nEMBED 3\n<p>three<br>\nfour</p>\n");
	});

	it("transcludes an imported tweet by its URL", () => {
		expect(flat("https://x.com/old_name/status/1207732523716902912")).toBe("EMBED 5\n");
	});

	it("links rather than transcludes a note's URL within a line, a labeled link, or a list", () => {
		expect(flat("see https://pkm.example.org/n/3 here")).toBe('<p>see <a href="/n/3">https://pkm.example.org/n/3</a> here</p>\n');
		expect(flat("[that](https://pkm.example.org/n/3)")).toBe('<p><a href="/n/3">that</a></p>\n');
		expect(flat("- https://pkm.example.org/n/3")).toBe('<ul>\n<li><a href="/n/3">https://pkm.example.org/n/3</a></li>\n</ul>\n');
	});

	it("doesn't cut a paragraph inside emphasis", () => {
		expect(flat("*before\nhttps://pkm.example.org/n/3\nafter*")).toBe(
			'<p><em>before<br>\n<a href="/n/3">https://pkm.example.org/n/3</a><br>\nafter</em></p>\n',
		);
	});

	it("leaves a note's URL in code alone", () => {
		expect(flat("```\nhttps://pkm.example.org/n/3\n```")).toBe("<pre><code>https://pkm.example.org/n/3\n</code></pre>\n");
	});

	it("keeps a tweet which wasn't imported as a link", () => {
		expect(flat("https://x.com/someone/status/2019813802049696064")).toContain("<a href=");
	});
});

describe("render_body, text", () => {
	it("escapes, links URLs, and keeps lines", () => {
		expect(flat("a & <b>\nhttps://example.com/x?y=1&z=2", "text")).toBe(
			'<div class="text">a &amp; &lt;b&gt;\n<a href="https://example.com/x?y=1&amp;z=2" target="_blank" rel="noopener noreferrer">https://example.com/x?y=1&amp;z=2</a></div>',
		);
	});

	it("transcludes a note quoted at the end, as Twitter puts a quote tweet", () => {
		expect(flat("look at this https://x.com/notegone/status/1207732523716902912", "text")).toBe('<div class="text">look at this</div>EMBED 5\n');
	});

	it("shows html as its source", () => {
		expect(flat("<b>hi</b> https://example.com", "html")).toBe('<div class="text">&lt;b&gt;hi&lt;/b&gt; https://example.com</div>');
	});
});
