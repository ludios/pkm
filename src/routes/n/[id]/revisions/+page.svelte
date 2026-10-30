<!-- Model-output: Claude Opus 5.5 -->
<script lang="ts">
	import { SvelteSet } from "svelte/reactivity";
	import { NoteStore } from "#lib/client/store.svelte.ts";
	import NoteBody from "#lib/components/NoteBody.svelte";
	import Time from "#lib/components/Time.svelte";
	import { revision_diff, type DiffPart } from "#lib/diff.ts";
	import { excerpt, note_path, type Revision } from "#lib/note.ts";
	import type { PageProps } from "./$types";

	let { data }: PageProps = $props();

	/** For rendering revisions, with the notes they embed */
	const store = $derived(new NoteStore({ notes: [], related: data.related, next: null }, {
		origins: data.origins, link_origin: data.link_origin, order: "newest", query: null, query_text: "", accepts: () => false,
	}));
	/** The revisions shown rendered, rather than as text */
	const rendered = new SvelteSet<number>();

	/**
	 * @param previous the revision before, or undefined for the oldest
	 * @returns the revision's text, marked with what changed since `previous`
	 */
	function changes(revision: Revision, previous: Revision | undefined): DiffPart[] {
		return previous === undefined ? [{ kind: "same", text: revision.body }] : revision_diff(previous.body, revision.body);
	}

	function toggle(revision: number): void {
		if (!rendered.delete(revision)) {
			rendered.add(revision);
		}
	}
</script>

<svelte:head>
	<title>Revisions of {excerpt(data.note.body, 60) || "a note"} · pkm</title>
</svelte:head>

<a class="back" href={note_path(data.note.id)}>← {excerpt(data.note.body) || "The note"}</a>

{#each data.revisions as revision, i (revision.revision)}
	{@const previous = data.revisions[i + 1]}
	<section class="revision">
		<div class="meta label">
			<span class="number">Revision {revision.revision}</span>
			<Time iso={revision.saved_time} full />
			{#if revision.agent !== null}
				<span>by {revision.agent}</span>
			{/if}
			{#if previous !== undefined && previous.format !== revision.format}
				<span>{previous.format} → {revision.format}</span>
			{/if}
			<button type="button" class="label-button" onclick={() => toggle(revision.revision)}>
				{rendered.has(revision.revision) ? (previous === undefined ? "Text" : "Changes") : "Rendered"}
			</button>
		</div>
		{#if rendered.has(revision.revision)}
			<NoteBody note={{ ...data.note, ...revision }} {store} ancestors={[]} terms={[]} />
		{:else}
			<!-- On one line, as the whitespace between tags would show -->
			<div class="diff">{#each changes(revision, previous) as part, j (j)}{#if part.kind === "skipped"}<span class="skipped label">{part.lines} unchanged lines</span>{:else if part.kind === "added"}<ins>{part.text}</ins>{:else if part.kind === "removed"}<del>{part.text}</del>{:else}{part.text}{/if}{/each}</div>
		{/if}
	</section>
{/each}

<style>
	.back {
		display: block;
		margin: 16px 0 2px;
		font-size: 14px;
		color: var(--text-muted);
		text-decoration: none;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.back:hover {
		color: var(--accent);
	}

	.revision {
		padding: 14px 0;
		border-bottom: 1px solid var(--rule);
	}

	.meta {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0 16px;
		margin-bottom: 6px;
		color: var(--text-muted);
	}

	.number {
		color: var(--accent);
	}

	.meta button {
		margin-left: auto;
	}

	.diff {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	ins {
		background-color: var(--mark);
		text-decoration: none;
	}

	del {
		color: var(--text-muted);
		text-decoration-color: var(--text-muted);
	}

	.skipped {
		display: block;
		margin: 4px 0;
		color: var(--text-muted);
	}
</style>
