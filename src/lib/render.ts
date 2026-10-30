// Model-output: Claude Opus 5.5

// Turns a note's body into HTML, split where it transcludes other notes, so
// that a component can show each transcluded note between the pieces.

import { A } from "ayy";
import MarkdownIt, { type Env } from "markdown-it";
import type { Format, Related } from "./note.ts";
import { note_path } from "./note.ts";
import { parse_ref } from "./refs.ts";


/** A piece of a rendered body */
export type Segment =
	| { kind: "html";  html: string }
	| { kind: "embed"; note_id: number; url: string };

/** What rendering needs to know besides the body */
export interface RenderContext {
	/** Origins whose `/n/<id>` URLs are notes; see refs.ts */
	origins: readonly string[];
	/** Which imported tweets became which notes */
	tweet_notes: Related["tweet_notes"];
}

/**
 * @param url a URL from a note's body
 * @returns the id of the note which `url` refers to, or null if it's an
 *          ordinary URL, such as one of a tweet which wasn't imported
 */
export function resolve_url(url: string, ctx: RenderContext): number | null {
	const ref = parse_ref(url, ctx.origins);
	if (ref === null) {
		return null;
	}
	if (ref.kind === "note") {
		return ref.id;
	}
	return ctx.tweet_notes[ref.id] ?? null;
}

/** @param env what render_markdown passed to markdown-it, which passes it to the rules */
function ctx_of(env: Env | undefined): RenderContext {
	const ctx = env?.["ctx"];
	A(ctx !== undefined, "render_markdown passes its context in env");
	return ctx as RenderContext;
}

// CommonMark plus GitHub's tables and strikethrough. Raw HTML is escaped,
// so no sanitizer is needed. A single newline is a line break, as in GitHub
// comments and tweets. Only URLs with a scheme become links: fuzzy linking
// would turn file names such as foo.ts and README.md into links.
const md = new MarkdownIt({ html: false, linkify: true, breaks: true });
md.linkify.set({ fuzzyLink: false, fuzzyEmail: false, fuzzyIP: false });
// Nor protocol-relative ones: //foo would be a path in a note about code
md.linkify.add("//", null);

const Token = md.core.State.prototype.Token;
type Token = InstanceType<typeof Token>;

md.renderer.rules["link_open"] = (tokens, idx, options, env, self) => {
	const token = tokens[idx]!;
	const href = String(token.attrGet("href") ?? "");
	const note_id = resolve_url(href, ctx_of(env));
	if (note_id !== null) {
		token.attrSet("href", note_path(note_id));
	} else if (/^https?:/i.test(href)) {
		// Opening a link shouldn't leave the page with a half-written note on it
		token.attrSet("target", "_blank");
		token.attrSet("rel", "noopener noreferrer");
	}
	return self.renderToken(tokens, idx, options);
};

function clone(token: Token, children?: Token[]): Token {
	const copy: Token = Object.assign(Object.create(Object.getPrototypeOf(token) as object) as Token, token);
	if (children !== undefined) {
		copy.children = children;
	}
	return copy;
}

/**
 * @param children an inline token's children
 * @returns the children split at line breaks, without the breaks
 */
function split_lines(children: Token[]): Token[][] {
	const lines: Token[][] = [[]];
	for (const child of children) {
		if (child.type === "softbreak" || child.type === "hardbreak") {
			lines.push([]);
		} else {
			lines.at(-1)!.push(child);
		}
	}
	return lines;
}

/**
 * @param line the inline tokens of one line of a paragraph
 * @returns the note which the line transcludes, if it's nothing but a bare
 *          URL of a note; a [labeled](link) is only a link
 */
function line_embed(line: Token[], ctx: RenderContext): { note_id: number; url: string } | null {
	const tokens = line.filter((t) => !(t.type === "text" && t.content.trim() === ""));
	const [open, text, close] = tokens;
	if (tokens.length !== 3 || open?.type !== "link_open" || text?.type !== "text" || close?.type !== "link_close") {
		return null;
	}
	if (open.markup !== "linkify" && open.markup !== "autolink") {
		return null;
	}
	const url = String(open.attrGet("href") ?? "");
	const note_id = resolve_url(url, ctx);
	return note_id === null ? null : { note_id, url };
}

function render_markdown(body: string, ctx: RenderContext): Segment[] {
	const env: Env = { ctx };
	const tokens = md.parse(body, env);
	const segments: Segment[] = [];
	let pending: Token[] = [];
	const flush = () => {
		if (pending.length > 0) {
			segments.push({ kind: "html", html: md.renderer.render(pending, md.options, env) });
			pending = [];
		}
	};

	for (let i = 0; i < tokens.length; i++) {
		const token = tokens[i]!;
		const inline = tokens[i + 1];
		const close  = tokens[i + 2];
		// Only a paragraph at the top level is split; one inside a list or a
		// quote would need its containers closed and reopened around the embed.
		if (token.type !== "paragraph_open" || token.level !== 0 || inline?.type !== "inline" || close === undefined) {
			pending.push(token);
			continue;
		}
		const lines = split_lines(inline.children ?? []);
		// A line inside *emphasis* or the like can't be cut out, or the pieces'
		// HTML would open a tag in one and close it in another.
		let open_markup = 0;
		const embeds = lines.map((line) => {
			const embed = open_markup === 0 ? line_embed(line, ctx) : null;
			for (const t of line) {
				open_markup += t.type === "link_open" || t.type === "link_close" ? 0 : t.nesting;
			}
			return embed;
		});
		if (embeds.every((e) => e === null)) {
			pending.push(token, inline, close);
			i += 2;
			continue;
		}

		let run: Token[] = [];
		const flush_run = () => {
			if (run.length > 0) {
				pending.push(clone(token), clone(inline, run), clone(close));
				run = [];
			}
		};
		lines.forEach((line, n) => {
			const embed = embeds[n];
			if (embed) {
				flush_run();
				flush();
				segments.push({ kind: "embed", ...embed });
			} else {
				if (run.length > 0) {
					run.push(new Token("softbreak", "br", 0));
				}
				run.push(...line);
			}
		});
		flush_run();
		i += 2;
	}
	flush();
	return segments;
}

/** @returns `line`, HTML-escaped, with its URLs as links */
function linkify_line(line: string, ctx: RenderContext): string {
	const matches = md.linkify.match(line) ?? [];
	let html = "";
	let at = 0;
	for (const match of matches) {
		html += md.utils.escapeHtml(line.slice(at, match.index));
		const note_id = resolve_url(match.url, ctx);
		const attrs = note_id !== null
			? `href="${md.utils.escapeHtml(note_path(note_id))}"`
			: `href="${md.utils.escapeHtml(md.normalizeLink(match.url))}" target="_blank" rel="noopener noreferrer"`;
		html += `<a ${attrs}>${md.utils.escapeHtml(match.text)}</a>`;
		at = match.lastIndex;
	}
	return html + md.utils.escapeHtml(line.slice(at));
}

// A text note's last line, ending in a URL after some text: how Twitter
// writes a quote tweet
const TRAILING_URL = /^(.*\S)\s+(https?:\/\/\S+)$/;

function render_text(body: string, ctx: RenderContext, linkify: boolean): Segment[] {
	const lines = body.replace(/\s+$/, "").split("\n");
	let trailing: Segment | null = null;
	const last = TRAILING_URL.exec(lines.at(-1) ?? "");
	if (last) {
		const note_id = resolve_url(last[2]!, ctx);
		if (note_id !== null) {
			lines[lines.length - 1] = last[1]!;
			trailing = { kind: "embed", note_id, url: last[2]! };
		}
	}

	const segments: Segment[] = [];
	let run: string[] = [];
	const flush_run = () => {
		if (run.length > 0) {
			segments.push({ kind: "html", html: `<div class="text">${run.join("\n")}</div>` });
			run = [];
		}
	};
	for (const line of lines) {
		const url = line.trim();
		const note_id = /^https?:\/\/\S+$/.test(url) ? resolve_url(url, ctx) : null;
		if (note_id !== null) {
			flush_run();
			segments.push({ kind: "embed", note_id, url });
		} else {
			run.push(linkify ? linkify_line(line, ctx) : md.utils.escapeHtml(line));
		}
	}
	flush_run();
	if (trailing) {
		segments.push(trailing);
	}
	return segments;
}

/**
 * Render a note's body. In markdown, a note's URL on a line of its own
 * transcludes the note, except inside a list, a quote, or code; in text, so
 * does one at the end of the last line. Elsewhere such a URL is a link to
 * the note's page here. Other http(s) links open in a new tab.
 *
 * @returns the HTML, in pieces, between which go the transcluded notes
 */
export function render_body(body: string, format: Format, ctx: RenderContext): Segment[] {
	switch (format) {
		case "markdown":
			return render_markdown(body, ctx);
		case "text":
			return render_text(body, ctx, true);
		case "html":
			// Shown as its source until a sanitizer earns its place
			return render_text(body, ctx, false);
	}
}
