<!-- Model-output: Claude Opus 5.5 -->
<script lang="ts">
	import type { Snippet } from "svelte";
	import { excerpt, note_path, type Note } from "#lib/note.ts";

	// Where a note is shown in a list or a thread, with what it replies to
	// above it, whether the note is there or deleted.

	interface Props {
		note:     { id: number; parent_id: number | null };
		/** What the note replies to, shown above it: a note, "deleted" if it's deleted, or null to show nothing */
		context:  Note | "deleted" | null;
		/** The note a thread page is about */
		focused?: boolean;
		/** How many notes above it it's nested under, a step in for each */
		depth?:   number;
		/** @returns the path of the page of a note of its thread, for the link to what it replies to */
		path_of?: (id: number) => string;
		children: Snippet;
	}

	let { note, context, focused = false, depth = 0, path_of = note_path, children }: Props = $props();
</script>

<article class="note" class:focused class:nested={depth > 0} style:--depth={depth} id="n{note.id}">
	{#if context === "deleted" && note.parent_id !== null}
		<a class="context" href={path_of(note.parent_id)}>↳ replying to a deleted note</a>
	{:else if context !== null && context !== "deleted"}
		<a class="context" href={path_of(context.id)}>↳ {excerpt(context.body) || "…"}</a>
	{/if}

	{@render children()}
</article>

<style>
	.note {
		/* Nested under `--depth` notes, a step in for each */
		--step:   16px;
		--indent: calc(var(--depth) * var(--step));
		position: relative;
		margin-left: var(--indent);
		padding: 14px 0 10px;
		border-bottom: 1px solid var(--rule);
	}

	/* Deep down, it keeps a width to read, and runs out past the right */
	.nested {
		min-width: max(16rem, 50%);
	}

	/* A hairline down from each note it's nested under, through its own bottom rule */
	.nested::after {
		content: "";
		position: absolute;
		top: 0;
		bottom: -1px;
		left: calc(-1 * var(--indent));
		width: var(--indent);
		background-image: repeating-linear-gradient(to right, var(--rule) 0 1px, transparent 1px var(--step));
		pointer-events: none;
	}

	/* Chosen with j and k (see +layout.svelte): a bar in the gutter, inset from the rules */
	.note:global([data-selected])::before {
		content: "";
		position: absolute;
		left: -12px;
		top: 14px;
		bottom: 10px;
		width: 2px;
		background-color: var(--accent);
	}

	.focused {
		background-color: var(--tint);
		margin-left: calc(var(--indent) - var(--gutter));
		margin-right: calc(-1 * var(--gutter));
		padding-left: var(--gutter);
		padding-right: var(--gutter);
	}

	.focused.nested::after {
		left: calc(var(--gutter) - var(--indent));
	}

	/* Its text is a gutter in, so its bar is too, inside the tint */
	.focused:global([data-selected])::before {
		left: calc(var(--gutter) - 12px);
	}

	.context {
		display: block;
		margin-bottom: 4px;
		font-size: 14px;
		color: var(--text-muted);
		text-decoration: none;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	a.context:hover {
		color: var(--accent);
	}
</style>
