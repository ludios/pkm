<!-- Model-output: Claude Opus 5.5 -->
<script lang="ts">
	import { api } from "#lib/client/api.ts";
	import { NoteStore } from "#lib/client/store.svelte.ts";
	import Composer from "#lib/components/Composer.svelte";
	import NoteList from "#lib/components/NoteList.svelte";
	import type { Note, Related } from "#lib/note.ts";
	import { is_empty, parse_query } from "#lib/search_query.ts";
	import type { PageProps } from "./$types";

	let { data }: PageProps = $props();

	const query = $derived(parse_query(data.q));
	const searching = $derived(!is_empty(query));
	const store = $derived(new NoteStore(data.page, {
		origins:     data.origins,
		link_origin: data.link_origin,
		order:       "newest",
		query:       searching ? query : null,
		query_text:  data.q,
	}));

	async function post(body: string): Promise<void> {
		const result = await api<{ note: Note; related: Related }>("POST", "/api/notes", { body });
		store.add(result.note, result.related);
	}
</script>

<svelte:head>
	<title>{searching ? `${data.q} · pkm` : "pkm"}</title>
</svelte:head>

<section class="compose">
	<Composer draft_key="new" placeholder="Write a note" submit_label="Post" main onsubmit={post} />
</section>

{#if searching}
	<h2 class="label">
		{#if store.notes.length === 0}
			No notes match
		{:else}
			Notes matching
		{/if}
		{#each query.include as term, i (i)}<span class="term">{term}</span>{/each}
		{#each query.exclude as term, i (i)}<span class="term excluded">{term}</span>{/each}
	</h2>
{/if}

<NoteList {store} terms={query.include} />

<style>
	.compose {
		padding: 16px 0;
		border-bottom: 1px solid var(--rule);
	}

	h2 {
		margin: 20px 0 4px;
		color: var(--text-muted);
	}

	.term {
		margin-left: 8px;
		color: var(--accent);
		text-transform: none;
		letter-spacing: normal;
		font-size: 13px;
	}

	.excluded {
		text-decoration: line-through;
	}
</style>
