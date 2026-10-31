<!-- Model-output: Claude Opus 5.5 -->
<script lang="ts">
	import type { NoteStore } from "#lib/client/store.svelte.ts";
	import Note from "./Note.svelte";

	interface Props {
		store: NoteStore;
		terms: string[];
	}

	let { store, terms }: Props = $props();

	// null once its {#if} block is gone, at the last page
	let sentinel = $state<HTMLElement | null>(null);

	// Load the next page as the end of the list comes near
	$effect(() => {
		if (!sentinel) {
			return;
		}
		const observer = new IntersectionObserver((entries) => {
			if (entries.some((e) => e.isIntersecting)) {
				void store.load_more();
			}
		}, { rootMargin: "1200px 0px" });
		observer.observe(sentinel);
		return () => observer.disconnect();
	});
</script>

{#each store.notes as note (note.id)}
	<Note
		{note}
		{store}
		{terms}
		context={note.parent_id === null ? null : store.find(note.parent_id) ?? "deleted"}
	/>
{/each}

{#if store.next !== null}
	<div class="more" bind:this={sentinel}>
		{#if store.load_error}
			<span class="error">{store.load_error}</span>
			<button type="button" class="label-button" onclick={() => store.load_more()}>Try again</button>
		{:else}
			<span class="label muted">Loading…</span>
		{/if}
	</div>
{:else if store.notes.length > 0}
	<div class="more label muted">The end</div>
{/if}

<style>
	.more {
		padding: 24px 0;
		text-align: center;
	}
</style>
