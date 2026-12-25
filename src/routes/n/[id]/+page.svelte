<script lang="ts">
	import { refreshAll } from "$app/navigation";
	import { page } from "$app/state";
	import { NoteStore } from "#lib/client/store.svelte.ts";
	import NoteView from "#lib/components/Note.svelte";
	import Outline from "#lib/components/Outline.svelte";
	import Thread from "#lib/components/Thread.svelte";
	import type { PageProps } from "./$types";

	let { data }: PageProps = $props();

	// A reply to a note which quotes this one doesn't quote it
	const quoting = $derived(new NoteStore(data.quoting, { origins: data.origins, link_origin: data.link_origin, order: "newest", query: null, query_text: "", accepts: () => false }));

	const LAYOUTS = [["flat", "Flat"], ["nest", "Nested"], ["outline", "Outline"]] as const;
	/** How a thread is shown which isn't shown as an outline */
	const thread_layout = $derived(page.url.searchParams.get("thread") === "nest" ? "nest" : "flat");
	const layout = $derived(data.outline === null ? thread_layout : "outline");
</script>

<p class="layout label">
	{#each LAYOUTS as [name, label] (name)}
		{#if name === layout}
			<span aria-current="true">{label}</span>
		{:else}
			<a href="?thread={name}" data-sveltekit-reset="false">{label}</a>
		{/if}
	{/each}
</p>

{#if data.outline !== null}
	<!-- Not again when the page loads anew, as after a note under "Quoted by" was deleted -->
	{#key data.id}
		<Outline page={data.outline} note_id={data.id} origins={data.origins} link_origin={data.link_origin} />
	{/key}
{:else}
	{#if data.outline_refusal !== null}
		<p class="error">{data.outline_refusal}.</p>
	{/if}
	<Thread thread={data.thread} note_id={data.id} layout={thread_layout} origins={data.origins} link_origin={data.link_origin} />
{/if}

{#if quoting.notes.length > 0}
	<h2 class="label">Quoted by</h2>
	{#each quoting.notes as note (note.id)}
		<!-- Their store is the page's other one, so a change to one reloads both -->
		<NoteView {note} store={quoting} terms={[]} context={null} onmoved={() => refreshAll()} ondeleted={() => refreshAll()} />
	{/each}
{/if}

<style>
	.layout {
		display: flex;
		justify-content: flex-end;
		gap: 16px;
		margin: 12px 0 0;
	}

	.layout a {
		text-decoration: none;
	}

	.layout a:hover {
		text-decoration: underline;
	}

	.layout span {
		color: var(--text-muted);
	}

	h2 {
		margin: 32px 0 0;
		color: var(--accent);
	}
</style>
