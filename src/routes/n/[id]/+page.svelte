<!-- Model-output: Claude Opus 5.5 -->
<script lang="ts">
	import { afterNavigate, goto, refreshAll } from "$app/navigation";
	import { page } from "$app/state";
	import { api } from "#lib/client/api.ts";
	import { move_draft } from "#lib/client/drafts.ts";
	import { NoteStore } from "#lib/client/store.svelte.ts";
	import Composer from "#lib/components/Composer.svelte";
	import NoteView from "#lib/components/Note.svelte";
	import NoteFrame from "#lib/components/NoteFrame.svelte";
	import { nest, type Nested } from "#lib/nest.ts";
	import { excerpt, note_path, type DeletedNote, type Note, type NoteTime, type Related } from "#lib/note.ts";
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

	/** How the page shows the thread: "flat", oldest first, or "nest", each reply under its parent */
	const layout = $derived(page.url.searchParams.get("thread") === "nest" ? "nest" : "flat");
	/** The thread's notes, and the deleted notes which some of them are below, oldest first */
	const members = $derived<(Note | DeletedNote)[]>([...store.notes, ...data.thread.deleted].toSorted((a, b) =>
		a.birth_time < b.birth_time ? -1 : a.birth_time > b.birth_time ? 1 : a.id - b.id,
	));
	/** The thread's notes in the order shown */
	const rows    = $derived<Nested<Note | DeletedNote>[]>(layout === "nest" ? nest(members) : members.map((note) => ({ note, depth: 0 })));

	/** @returns the path of a note's page, showing its thread as this page does */
	function path_of(id: number): string {
		return layout === "nest" ? `${note_path(id)}?thread=nest` : note_path(id);
	}

	/**
	 * @param row a note, and how many notes above it it's nested under
	 * @param i   its index in the rows
	 * @returns what it replies to, unless it's nested under that or follows it
	 */
	function context_of(row: Nested<Note | DeletedNote>, i: number): Note | "deleted" | null {
		const { note, depth } = row;
		if (note.parent_id === null || depth > 0 || note.parent_id === rows[i - 1]?.note.id) {
			return null;
		}
		return store.find(note.parent_id) ?? "deleted";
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

	// Show the note this page is about, unless it's shown first. After
	// SvelteKit's own scrolling, which would undo it; not when the thread
	// reloads, as after a delete; not on Back, Forward, or a reload, which
	// return to where the page was; and not when the page is shown again, as
	// when a search is left before it arrives, or its layout is switched.
	afterNavigate((navigation) => {
		const returning = navigation.type === "popstate" || (navigation.type === "enter" && loaded_again());
		const again = navigation.from?.url.pathname === navigation.to?.url.pathname;
		if (!returning && !again && rows[0]?.note.id !== data.id) {
			document.getElementById(`n${data.id}`)?.scrollIntoView({ block: "start" });
		}
	});

	/** The id of the note posted last from the box below the thread, or null */
	let posted = $state<number | null>(null);

	async function post(body: string): Promise<void> {
		// The page may show another thread by the time the server answers
		const thread = store;
		const result = await api<{ note: Note; related: Related }>("POST", "/api/notes", { body, parent_id: newest.id });
		thread.add(result.note, result.related);
		posted = result.note.id;
	}

	/**
	 * Deleting a note can leave notes above it with nothing below them to
	 * show, so the page reloads, and goes up the thread if the note it's about
	 * is one of those; or home, if the thread has no note left
	 */
	function deleted(): void {
		const whole = data.thread.previous_id === null && data.thread.next_id === null;
		if (whole && store.notes.length === 0) {
			void goto("/", { replace: true });
		} else {
			void refreshAll();
		}
	}
</script>

<svelte:head>
	<title>{focused ? excerpt(focused.body, 60) : "Deleted note"} · pkm</title>
</svelte:head>

{#if rows.length > 1}
	<p class="layout label">
		{#if layout === "nest"}
			<a href="?thread=flat" data-sveltekit-noscroll>Flatten replies</a>
		{:else}
			<a href="?thread=nest" data-sveltekit-noscroll>Nest replies</a>
		{/if}
	</p>
{/if}

<div class="thread" class:nested={layout === "nest"}>
	{#if data.thread.previous_id !== null}
		<p class="more label">
			{data.thread.before} earlier notes:
			<a href={path_of(data.thread.previous_id)}>the ones before these</a> ·
			<a href={path_of(data.thread.first.id)}>the first</a>
		</p>
	{/if}
	{#each rows as row, i (row.note.id)}
		{#if "deleted" in row.note}
			<NoteFrame note={row.note} context={context_of(row, i)} focused={row.note.id === data.id} depth={row.depth} {path_of}>
				<p class="deleted label">Deleted</p>
			</NoteFrame>
		{:else}
			<NoteView
				note={row.note}
				{store}
				terms={[]}
				context={context_of(row, i)}
				focused={row.note.id === data.id}
				depth={row.depth}
				{path_of}
				onmoved={() => refreshAll()}
				ondeleted={deleted}
			/>
		{/if}
	{/each}
	{#if data.thread.next_id !== null}
		<p class="more label">
			{data.thread.after} later notes:
			<a href={path_of(data.thread.next_id)}>the ones after these</a> ·
			<a href={path_of(data.thread.end.id)}>the newest</a>
		</p>
	{/if}
	{#if store.last_added !== null && !store.notes.some((n) => n.id === store.last_added?.id)}
		<p class="more label">Posted, after the notes shown · <a href={path_of(store.last_added.id)}>see it</a></p>
	{:else if store.last_added !== null && store.last_added.id === posted && rows.at(-1)?.note.id !== posted}
		<!-- Nested under a note further up than the last -->
		<p class="more label">Posted, further up · <a href="#n{posted}">see it</a></p>
	{/if}
</div>

<section class="continue">
	<!-- One draft for the thread, whichever of its notes the page is about -->
	<Composer draft_key="thread:{data.thread.first.id}" placeholder="Continue the thread" submit_label="Post" main onsubmit={post} url_of={(id) => store.url_of(id)} />
</section>

{#if quoting.notes.length > 0}
	<h2 class="label">Quoted by</h2>
	{#each quoting.notes as note (note.id)}
		<!-- Their store is the page's other one, so a change to one reloads both -->
		<NoteView {note} store={quoting} terms={[]} context={null} onmoved={() => refreshAll()} ondeleted={() => refreshAll()} />
	{/each}
{/if}

<style>
	.layout {
		margin: 12px 0 0;
		text-align: right;
	}

	.layout a {
		text-decoration: none;
	}

	.layout a:hover {
		text-decoration: underline;
	}

	.thread {
		padding-top: 4px;
	}

	/* Notes nested deep run out past the right, and the thread scrolls
	   sideways rather than the page. Across the gutters, where the note the
	   page is about is tinted. */
	.nested {
		margin: 0 calc(-1 * var(--gutter));
		padding-left: var(--gutter);
		padding-right: var(--gutter);
		overflow-x: auto;
	}

	.deleted {
		margin: 0;
		color: var(--text-muted);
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
		color: var(--accent);
	}
</style>
