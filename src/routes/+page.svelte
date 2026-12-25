<script lang="ts">
	import { onDestroy, tick } from "svelte";
	import { refreshAll, snapshot } from "$app/navigation";
	import { page } from "$app/state";
	import { api } from "#lib/client/api.ts";
	import { insert_text } from "#lib/client/insert.ts";
	import { at_or_after, NoteStore } from "#lib/client/store.svelte.ts";
	import Composer from "#lib/components/Composer.svelte";
	import NoteList from "#lib/components/NoteList.svelte";
	import Time from "#lib/components/Time.svelte";
	import { excerpt, note_path, type Note, type NoteTime, type Related } from "#lib/note.ts";
	import { is_empty, matches, parse_query } from "#lib/search_query.ts";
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

	/** The note at the top of the view: its place in the list, and its distance from the top of the viewport */
	interface Anchor extends NoteTime {
		top: number;
	}

	/**
	 * @returns the first note in view, below the header, or null if none is;
	 *          null at the top of the page too, which should show what's new
	 */
	function first_in_view(): Anchor | null {
		if (window.scrollY === 0) {
			return null;
		}
		const header = document.querySelector("header")?.getBoundingClientRect().bottom ?? 0;
		for (const note of store.notes) {
			const box = document.getElementById(`n${note.id}`)?.getBoundingClientRect();
			if (box !== undefined && box.bottom > header) {
				return { id: note.id, birth_time: note.birth_time, top: box.top };
			}
		}
		return null;
	}

	/**
	 * Load the notes down to `anchor` again, and put the note at its place
	 * where it was in the view, unless the owner scrolls, types, or leaves first
	 */
	async function come_back_to(anchor: Anchor): Promise<void> {
		const list = store;
		const href = page.url.href;
		let moved = false;
		const watching = new AbortController();
		for (const type of ["wheel", "touchmove", "keydown", "mousedown"]) {
			window.addEventListener(type, () => (moved = true), { capture: true, passive: true, signal: watching.signal });
		}
		const staying = (): boolean => !moved && page.url.href === href;
		try {
			await list.load_through(anchor, staying);
			await tick();
		} finally {
			watching.abort();
		}
		if (!staying()) {
			return;
		}
		// The anchor's note, or the next, if it was deleted or no longer matches the search
		const note = list.notes.find((n) => at_or_after(n, anchor));
		const box = note === undefined ? undefined : document.getElementById(`n${note.id}`)?.getBoundingClientRect();
		if (box !== undefined) {
			window.scrollBy(0, box.top - anchor.top);
		}
	}

	// Back to the timeline or a search, SvelteKit scrolls to where it was, but
	// only the first page is there. The notes themselves aren't kept, as they
	// may have changed meanwhile, as by a reply on a thread's page.
	snapshot<Anchor | null>({
		capture: first_in_view,
		restore: (anchor) => {
			if (anchor !== null) {
				void come_back_to(anchor);
			}
		},
	});

	/** The note whose thread the new note will join, as chosen from `similar` */
	let joining = $state<Note | null>(null);
	/** Old notes like the one being written */
	let similar = $state<Note[]>([]);
	/** A note just posted which the list doesn't show, as one which a search wouldn't find */
	let posted_unlisted = $state<number | null>(null);
	let similar_timer: ReturnType<typeof setTimeout> | undefined;
	let similar_asked = 0;
	// A lookup for a page which is gone would be wasted
	onDestroy(() => clearTimeout(similar_timer));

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
				const result = await api<{ similar: Note[] }>("POST", "/api/similar", { text });
				// A slower answer to an older draft mustn't replace a newer one
				if (asked === similar_asked) {
					similar = result.similar.filter((s) => s.id !== joining?.id);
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
		const field = document.activeElement;
		// The composer keeps the focus after posting, but when empty, nothing is being written
		const typing = (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) && field.value !== "";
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

	function join(s: Note): void {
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
		const result = await api<{ note: Note; related: Related }>("POST", "/api/notes", joined === null ? { body } : { body, thread_of: joined.id });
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
					<a href={note_path(joining.id)}>{excerpt(joining.body, 80)}</a>
					<!-- mousedown would take the focus from the text -->
					<button type="button" class="label-button ink-muted" onmousedown={(e) => e.preventDefault()} onclick={stop_joining}>Don't</button>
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
			{#each similar as s (s.id)}
				<li>
					<a class="excerpt" href={note_path(s.id)}>{excerpt(s.body, 100)}</a>
					<span class="actions label">
						<span class="muted"><Time iso={s.birth_time} /></span>
						<!-- mousedown would take the focus from the text -->
						<button type="button" class="label-button ink-link" onmousedown={(e) => e.preventDefault()} onclick={() => join(s)}>Add to thread</button>
						<button type="button" class="label-button ink-quote" onmousedown={(e) => e.preventDefault()} onclick={() => insert_text(store.url_of(s.id))}>Quote</button>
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
		{#each query.include as term, i (i)}<span class="term match">{term}</span>{/each}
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
		color: var(--accent);
	}

	.term {
		margin-left: 8px;
		padding: 0 4px;
		color: var(--text);
		border-radius: 2px;
		text-transform: none;
		letter-spacing: normal;
		font-size: 13px;
	}

	/* A word to find, marked as what matches it is */
	.match {
		background-color: var(--mark);
	}

	.excluded {
		text-decoration: line-through;
	}
</style>
