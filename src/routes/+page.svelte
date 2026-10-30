<!-- Model-output: Claude Opus 5.5 -->
<script lang="ts">
	import { refreshAll } from "$app/navigation";
	import { api } from "#lib/client/api.ts";
	import { NoteStore } from "#lib/client/store.svelte.ts";
	import Composer, { insert_into_composer } from "#lib/components/Composer.svelte";
	import NoteList from "#lib/components/NoteList.svelte";
	import Time from "#lib/components/Time.svelte";
	import { excerpt, note_path, type Note, type Related } from "#lib/note.ts";
	import { is_empty, matches, parse_query } from "#lib/search_query.ts";
	import type { Similar } from "#lib/server/similar.ts";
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
		// A search's results take only a new note which the search would find
		accepts:     (note) => !searching || matches(query, note),
	}));

	/** The thread which the new note will join, as chosen from `similar` */
	let joining = $state<Similar | null>(null);
	/** Old notes like the one being written */
	let similar = $state<Similar[]>([]);
	/** A note just posted which the list doesn't show, as one which a search wouldn't find */
	let posted_unlisted = $state<number | null>(null);
	let similar_timer: ReturnType<typeof setTimeout> | undefined;
	let similar_asked = 0;

	/** Look for notes like the draft once typing pauses */
	function ontext(text: string): void {
		clearTimeout(similar_timer);
		// An answer about an earlier draft, still on its way, is no longer wanted
		const asked = ++similar_asked;
		if (text.trim().length < 12) {
			similar = [];
			return;
		}
		similar_timer = setTimeout(async () => {
			try {
				const result = await api<{ similar: Similar[] }>("POST", "/api/similar", { text });
				// A slower answer to an older draft mustn't replace a newer one
				if (asked === similar_asked) {
					similar = result.similar.filter((s) => s.note.id !== joining?.note.id);
				}
			} catch {
				// Suggestions are a nicety; the composer works without them
			}
		}, 700);
	}

	// Notes written elsewhere, as on the phone, show up when the owner comes back
	// to this tab after a while, unless that would disturb what they were doing.
	let hidden_since = Date.now();
	function refresh_if_idle(): void {
		const typing = document.activeElement instanceof HTMLTextAreaElement || document.activeElement instanceof HTMLInputElement;
		if (!typing && window.scrollY < 200 && !document.querySelector("article.note form")) {
			void refreshAll();
		}
	}

	function onvisibilitychange(): void {
		if (document.visibilityState === "hidden") {
			hidden_since = Date.now();
		} else if (Date.now() - hidden_since > 30_000) {
			refresh_if_idle();
		}
	}

	/** iOS Safari shows a page from its back-forward cache as it was */
	function onpageshow(event: PageTransitionEvent): void {
		if (event.persisted) {
			refresh_if_idle();
		}
	}

	function join(s: Similar): void {
		joining = s;
		similar = similar.filter((x) => x !== s);
	}

	function stop_joining(): void {
		joining = null;
	}

	async function post(body: string): Promise<void> {
		// The page may show another search by the time the server answers
		const list = store;
		// The next note, typed while this one is on its way, may join a thread of its own
		const joined = joining;
		const result = await api<{ note: Note; related: Related }>("POST", "/api/notes", { body, parent_id: joined?.thread_end ?? null });
		list.add(result.note, result.related);
		// The page may show another list by now, which may not have it
		posted_unlisted = list === store && list.notes.some((n) => n.id === result.note.id) ? null : result.note.id;
		if (joining === joined) {
			joining = null;
		}
	}
</script>

<svelte:head>
	<title>{searching ? `${data.q} · pkm` : "pkm"}</title>
</svelte:head>

<svelte:document {onvisibilitychange} />
<svelte:window {onpageshow} />

<section class="compose">
	<Composer draft_key="new" placeholder="Write a note — [[ to refer to another" submit_label="Post" main onsubmit={post} {ontext} url_of={(id) => store.url_of(id)}>
		{#snippet header()}
			{#if joining}
				<div class="joining">
					<span class="label">Adding to the thread of</span>
					<a href={note_path(joining.note.id)}>{excerpt(joining.note.body, 80)}</a>
					<button type="button" class="label-button" onclick={stop_joining}>Don't</button>
				</div>
			{/if}
		{/snippet}
	</Composer>
	{#if posted_unlisted !== null}
		<p class="posted label">Posted · <a href={note_path(posted_unlisted)}>see it</a></p>
	{/if}
	{#if similar.length > 0}
		<ul class="similar">
			<li class="label muted">Like this</li>
			{#each similar as s (s.note.id)}
				<li>
					<a class="excerpt" href={note_path(s.note.id)}>{excerpt(s.note.body, 100)}</a>
					<span class="actions label">
						<span class="muted"><Time iso={s.note.birth_time} /></span>
						<button type="button" class="label-button" onclick={() => join(s)}>Add to thread</button>
						<button type="button" class="label-button" onclick={() => insert_into_composer(store.url_of(s.note.id))}>Quote</button>
					</span>
				</li>
			{/each}
		</ul>
	{/if}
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
		{#if query.from !== null}<span class="term">from {query.from}</span>{/if}
		{#if query.until !== null}<span class="term">before {query.until}</span>{/if}
	</h2>
{/if}

<NoteList {store} terms={query.include} />

<style>
	.compose {
		padding: 16px 0;
		border-bottom: 1px solid var(--rule);
	}

	.joining {
		display: flex;
		align-items: baseline;
		gap: 10px;
		font-size: 14px;
		min-width: 0;
	}

	.joining .label {
		color: var(--text-muted);
		white-space: nowrap;
	}

	.joining a {
		flex: 1;
		min-width: 0;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		color: var(--text);
		text-decoration: none;
	}

	.posted {
		margin: 4px 0 0;
		color: var(--text-muted);
	}

	.similar {
		list-style: none;
		margin: 4px 0 0;
		padding: 0;
		font-size: 14px;
	}

	.similar li {
		display: flex;
		align-items: baseline;
		gap: 12px;
		padding: 3px 0;
	}

	.similar .excerpt {
		flex: 1;
		min-width: 0;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		color: var(--text-muted);
		text-decoration: none;
	}

	.similar .excerpt:hover {
		color: var(--text);
	}

	.similar .actions {
		display: flex;
		gap: 12px;
		white-space: nowrap;
	}

	/* On a phone, the actions go under the excerpt */
	@media (max-width: 600px) {
		.similar li {
			flex-wrap: wrap;
			gap: 0 12px;
		}

		.similar .excerpt {
			flex-basis: 100%;
		}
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
