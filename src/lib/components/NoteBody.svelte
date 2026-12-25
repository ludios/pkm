<script lang="ts">
	import type { NoteStore } from "#lib/client/store.svelte.ts";
	import { highlight } from "#lib/client/highlight.ts";
	import type { Note } from "#lib/note.ts";
	import { render_body, type Segment } from "#lib/render.ts";
	import Embed from "./Embed.svelte";

	interface Props {
		note:      Note;
		/** What to show of the note's body, rendered; all of it by default */
		segments?: Segment[];
		store:     NoteStore;
		/** The ids of the notes this one is embedded in, outermost first */
		ancestors: number[];
		/** A search's terms, to mark */
		terms:     string[];
	}

	let { note, segments, store, ancestors, terms }: Props = $props();

	const shown = $derived(segments ?? render_body(note.body, note.format, store.render_ctx));
	let element = $state<HTMLElement>();

	$effect(() => {
		void shown;
		if (element !== undefined) {
			highlight(element, terms);
		}
	});
</script>

<div class="body" bind:this={element}>
	{#each shown as segment, i (i)}
		{#if segment.kind === "html"}
			{@html segment.html}
		{:else}
			<Embed note_id={segment.note_id} url={segment.url} {store} ancestors={[...ancestors, note.id]} {terms} />
		{/if}
	{/each}
</div>

<style>
	.body {
		overflow-wrap: anywhere;
	}

	.body :global(p) {
		margin: 0 0 0.6em;
	}

	/* A link in a note turns purple once followed, as the page's own links don't */
	.body :global(a:visited) {
		color: var(--visited);
	}

	.body :global(:is(p, ul, ol, pre, blockquote, table, .text):last-child) {
		margin-bottom: 0;
	}

	.body :global(.text) {
		white-space: pre-wrap;
		margin-bottom: 0.6em;
	}

	.body :global(:is(ul, ol)) {
		margin: 0 0 0.6em;
		padding-left: 1.4em;
	}

	.body :global(pre) {
		overflow-x: auto;
		padding: 8px 10px;
		margin: 0 0 0.6em;
		background-color: color-mix(in srgb, var(--text) 5%, var(--card));
		line-height: 1.4;
	}

	.body :global(:not(pre) > code) {
		padding: 1px 3px;
		background-color: color-mix(in srgb, var(--text) 6%, var(--card));
	}

	.body :global(blockquote) {
		margin: 0 0 0.6em;
		padding-left: 12px;
		border-left: 1px solid var(--rule-strong);
		color: var(--text-muted);
	}

	.body :global(:is(h1, h2, h3, h4, h5, h6)) {
		font-size: 1em;
		font-weight: 600;
		margin: 0 0 0.4em;
	}

	.body :global(hr) {
		border: none;
		border-top: 1px solid var(--rule);
		margin: 0.8em 0;
	}

	.body :global(table) {
		border-collapse: collapse;
		margin: 0 0 0.6em;
		display: block;
		overflow-x: auto;
	}

	.body :global(:is(th, td)) {
		padding: 4px 12px 4px 0;
		border-bottom: 1px solid var(--rule);
		text-align: left;
	}

	.body :global(img) {
		max-width: 100%;
	}
</style>
