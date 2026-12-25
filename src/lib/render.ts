// Turns a note's body into HTML, split where it transcludes other notes, so
// that a component can show each transcluded note between the pieces.

import { A } from "ayy";
import MarkdownIt, { type Env, type Token } from "markdown-it";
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

/**
 * @param tokens the top-level tokens of a body, or some of them
 * @param env    what the body was parsed with
 */
function render_tokens(tokens: Token[], env: Env, ctx: RenderContext): Segment[] {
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
					run.push(new MarkdownIt.Token("softbreak", "br", 0));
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

function render_markdown(body: string, ctx: RenderContext): Segment[] {
	const env: Env = { ctx };
	return render_tokens(md.parse(body, env), env, ctx);
}

/** @returns the text as HTML which shows it */
export function escape_html(text: string): string {
	return md.utils.escapeHtml(text);
}

/** @returns `line`, HTML-escaped, with its URLs as links */
function linkify_line(line: string, ctx: RenderContext): string {
	const matches = md.linkify.match(line) ?? [];
	let html = "";
	let at = 0;
	for (const match of matches) {
		html += escape_html(line.slice(at, match.index));
		const note_id = resolve_url(match.url, ctx);
		const attrs = note_id !== null
			? `href="${escape_html(note_path(note_id))}"`
			: `href="${escape_html(md.normalizeLink(match.url))}" target="_blank" rel="noopener noreferrer"`;
		html += `<a ${attrs}>${escape_html(match.text)}</a>`;
		at = match.lastIndex;
	}
	return html + escape_html(line.slice(at));
}

// A text note's last line, ending in a URL after some text: how Twitter
// writes a quote tweet
const TRAILING_URL = /^(.*\S)\s+(https?:\/\/\S+)$/;

/** @returns the note which a line of a text note transcludes, if it's nothing but the URL of a note */
function text_line_embed(line: string, ctx: RenderContext): { note_id: number; url: string } | null {
	const url = line.trim();
	const note_id = /^https?:\/\/\S+$/.test(url) ? resolve_url(url, ctx) : null;
	return note_id === null ? null : { note_id, url };
}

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
		const embed = text_line_embed(line, ctx);
		if (embed !== null) {
			flush_run();
			segments.push({ kind: "embed", ...embed });
		} else {
			run.push(linkify ? linkify_line(line, ctx) : escape_html(line));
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

/** A body's first line, and the rest of it, rendered apart */
export interface FirstLine {
	/** Where the line's content starts in the body, after any spaces and #s */
	at:   number;
	/** The line's content, as inline HTML */
	html: string;
	rest: Segment[];
}

/** @returns the index in `body` where its line number `line` starts, from 0 */
function line_start(body: string, line: number): number {
	// What Markdown takes for the end of a line
	const ends = /\r\n?|\n/g;
	for (let i = 0; i < line; i++) {
		ends.exec(body);
	}
	return ends.lastIndex;
}

function split_markdown(body: string, ctx: RenderContext, drop: RegExp): FirstLine | null {
	const env: Env = { ctx };
	const tokens = md.parse(body, env);
	const [open, inline, close] = tokens;
	if (open === undefined || open.map === null || inline?.type !== "inline" || close === undefined) {
		return null;
	}
	const children = inline.children ?? [];
	let first = children;
	let below: Token[] = [];
	if (open.type === "paragraph_open") {
		first = split_lines(children)[0]!;
		if (first.reduce((sum, t) => sum + t.nesting, 0) !== 0 || line_embed(first, ctx) !== null) {
			// *Emphasis* or a link which runs on into the next line can't be cut, and an embed isn't a line of text
			return null;
		}
		const others = children.slice(first.length + 1);
		below = others.length === 0 ? [] : [clone(open), clone(inline, others), clone(close)];
	} else if (open.type !== "heading_open" || !open.markup.startsWith("#") || inline.content === "") {
		return null;
	}
	const start = line_start(body, open.map[0]);
	const lead  = (open.type === "heading_open" ? /^ {0,3}#+[ \t]*/ : /^[ \t]*/).exec(body.slice(start))![0];
	const shown = first.map((t, i) => i === 0 && t.type === "text" ? Object.assign(clone(t), { content: t.content.replace(drop, "") }) : t);
	return {
		at:   start + lead.length,
		html: md.renderer.renderInline(shown, md.options, env),
		rest: render_tokens([...below, ...tokens.slice(3)], env, ctx),
	};
}

function split_text(body: string, ctx: RenderContext, linkify: boolean, drop: RegExp): FirstLine | null {
	const lines = body.replace(/\s+$/, "").split("\n");
	const first = lines.findIndex((l) => l.trim() !== "");
	if (first === -1 || text_line_embed(lines[first]!, ctx) !== null) {
		return null;
	}
	const lead  = /^\s*/.exec(lines[first]!)![0].length;
	const at    = line_start(body, first) + lead;
	const line  = lines[first]!.slice(lead).replace(drop, "");
	const below = lines.slice(first + 1).join("\n").replace(/^(?:[ \t]*\n)+/, "");
	if (below !== "") {
		return { at, html: linkify ? linkify_line(line, ctx) : escape_html(line), rest: render_text(below, ctx, linkify) };
	}
	// The body's last line, so a note's URL at its end is an embed
	const segments = render_text(line, ctx, linkify);
	return {
		at,
		html: segments.flatMap((s) => s.kind === "html" ? s.html.replace(/^<div class="text">|<\/div>$/g, "") : []).join(""),
		rest: segments.filter((s) => s.kind === "embed"),
	};
}

/**
 * Render a body's first line which isn't blank apart from the rest, each as
 * it would be in the whole.
 * @param drop what to leave out of the start of the line's text
 * @returns null if the line isn't one which can be: a `#` heading with
 *          something in it, or a line of a paragraph which doesn't open
 *          *emphasis* or a link closed only later
 */
export function split_first_line(body: string, format: Format, ctx: RenderContext, drop = /^/): FirstLine | null {
	switch (format) {
		case "markdown":
			return split_markdown(body, ctx, drop);
		case "text":
			return split_text(body, ctx, true, drop);
		case "html":
			return split_text(body, ctx, false, drop);
	}
}
