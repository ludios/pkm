<!-- Model-output: Claude Opus 5.5 -->
<script lang="ts">
	import { afterNavigate, goto, refreshAll } from "$app/navigation";
	import { api } from "#lib/client/api.ts";
	import { move_draft } from "#lib/client/drafts.ts";
	import { NoteStore } from "#lib/client/store.svelte.ts";
	import Composer from "#lib/components/Composer.svelte";
	import NoteView from "#lib/components/Note.svelte";
	import { excerpt, note_path, type Note, type NoteTime, type Related } from "#lib/note.ts";
	import type { PageProps } from "./$types";

	let { data }: PageProps = $props();

	const options = $derived({ origins: data.origins, link_origin: data.link_origin, query: null, query_text: "" });
	// A reply to any note of the thread is in the thread; a reply to a note
	// which quotes this one doesn't quote it
	const store   = $derived(new NoteStore(data.thread, { ...options, order: "oldest", accepts: (note, s) => s.notes.some((n) => n.id === note.parent_id) }));
	const quoting = $derived(new NoteStore(data.quoting, { ...options, order: "newest", accepts: () => false }));
	const focused = $derived(store.find(data.id));
	/**
	 * The newest note in the thread, which a new note continues: the server's,
	 * or one posted since, which a long thread's page may not list
	 */
	const newest  = $derived([...store.notes, ...(store.last_added ? [store.last_added] : [])].reduce<NoteTime>((a, n) => n.birth_time >= a.birth_time ? n : a, data.thread.end));

	/**
	 * @param i the note's index in the thread
	 * @returns what it replies to, if that isn't the note just above it
	 */
	function context_of(note: Note, i: number): Note | "missing" | null {
		if (note.parent_id === null || note.parent_id === store.notes[i - 1]?.id) {
			return null;
		}
		return store.find(note.parent_id) ?? "missing";
	}

	// The draft is the thread's, named by its first note; if that changes while
	// this page stays, as when it's deleted or moved, the draft goes along.
	// Before the composer's own effect, which loads the draft of the new name.
	let shown: { id: number; first: number } | null = null;
	$effect.pre(() => {
		const now = { id: data.id, first: data.thread.first.id };
		if (shown !== null && shown.id === now.id && shown.first !== now.first) {
			move_draft(`thread:${shown.first}`, `thread:${now.first}`);
		}
		shown = now;
	});

	/** @returns whether the browser loaded the page by a reload, or Back or Forward */
	function loaded_again(): boolean {
		const entry = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
		return entry !== undefined && entry.type !== "navigate";
	}

	// Show the note this page is about, unless it starts the thread. After
	// SvelteKit's own scrolling, which would undo it; not when the thread
	// reloads, as after a delete; not on Back, Forward, or a reload, which
	// return to where the page was; and not when the page is shown again as it
	// is, as when a search is left before it arrives.
	afterNavigate((navigation) => {
		const returning = navigation.type === "popstate" || (navigation.type === "enter" && loaded_again());
		const again = navigation.from?.url.href === navigation.to?.url.href;
		if (!returning && !again && store.notes[0]?.id !== data.id) {
			document.getElementById(`n${data.id}`)?.scrollIntoView({ block: "start" });
		}
	});

	async function post(body: string): Promise<void> {
		// The page may show another thread by the time the server answers
		const thread = store;
		const result = await api<{ note: Note; related: Related }>("POST", "/api/notes", { body, parent_id: newest.id });
		thread.add(result.note, result.related);
	}

	/** Deleting a note can split the thread, if it had several replies, so the page reloads */
	function deleted(note: Note): void {
		if (note.id === data.id) {
			void goto(note.parent_id === null ? "/" : note_path(note.parent_id), { replace: true });
		} else {
			void refreshAll();
		}
	}
</script>

<svelte:head>
	<title>{focused ? excerpt(focused.body, 60) : "Note"} · pkm</title>
</svelte:head>

<div class="thread">
	{#if data.thread.previous_id !== null}
		<p class="more label">
			{data.thread.before} earlier notes:
			<a href={note_path(data.thread.previous_id)}>the ones before these</a> ·
			<a href={note_path(data.thread.first.id)}>the first</a>
		</p>
	{/if}
	{#each store.notes as note, i (note.id)}
		<NoteView
			{note}
			{store}
			terms={[]}
			context={context_of(note, i)}
			focused={note.id === data.id}
			onmoved={() => refreshAll()}
			ondeleted={() => deleted(note)}
		/>
	{/each}
	{#if data.thread.next_id !== null}
		<p class="more label">
			{data.thread.after} later notes:
			<a href={note_path(data.thread.next_id)}>the ones after these</a> ·
			<a href={note_path(data.thread.end.id)}>the newest</a>
		</p>
	{/if}
	{#if store.last_added !== null && !store.notes.some((n) => n.id === store.last_added?.id)}
		<p class="more label">Posted, after the notes shown · <a href={note_path(store.last_added.id)}>see it</a></p>
	{/if}
</div>

<section class="continue">
	<!-- One draft for the thread, whichever of its notes the page is about -->
	<Composer draft_key="thread:{data.thread.first.id}" placeholder="Continue the thread" submit_label="Post" main onsubmit={post} url_of={(id) => store.url_of(id)} />
</section>

{#if quoting.notes.length > 0}
	<h2 class="label">Quoted by</h2>
	{#each quoting.notes as note (note.id)}
		<NoteView {note} store={quoting} terms={[]} context={null} />
	{/each}
{/if}

<style>
	.thread {
		padding-top: 4px;
	}

	.more {
		margin: 12px 0;
		text-align: center;
	}

	.continue {
		padding: 16px 0;
		border-bottom: 1px solid var(--rule);
	}

	h2 {
		margin: 32px 0 0;
		color: var(--text-muted);
	}
</style>
