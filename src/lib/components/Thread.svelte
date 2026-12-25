<script lang="ts">
	import { afterNavigate, goto, refreshAll } from "$app/navigation";
	import { api } from "#lib/client/api.ts";
	import { move_draft } from "#lib/client/drafts.ts";
	import { is_return } from "#lib/client/navigation.ts";
	import { NoteStore } from "#lib/client/store.svelte.ts";
	import { nest, type Nested } from "#lib/nest.ts";
	import { excerpt, note_path, oldest_first, type DeletedNote, type Note, type Related, type ThreadPage } from "#lib/note.ts";
	import Composer from "./Composer.svelte";
	import NoteView from "./Note.svelte";
	import NoteFrame from "./NoteFrame.svelte";

	// A thread, oldest first or with each reply under the note it replies
	// to, and the box which continues it.

	interface Props {
		thread:      ThreadPage;
		/** The note which the page is about */
		note_id:     number;
		/** "flat", oldest first, or "nest", each reply under its parent */
		layout:      "flat" | "nest";
		/** Origins whose /n/<id> URLs are notes */
		origins:     string[];
		/** The origin to make notes' URLs with */
		link_origin: string;
	}

	let { thread, note_id, layout, origins, link_origin }: Props = $props();

	const store = $derived.by(() => {
		// A note just written is the thread's newest, so it's listed if the page shows
		// the thread's end. By the time the server answers, `thread` may be another one.
		const at_end = thread.next_id === null;
		return new NoteStore(thread, { origins, link_origin, order: "oldest", query: null, query_text: "", accepts: () => at_end });
	});
	const focused = $derived(store.find(note_id));

	/** The thread's notes, and the deleted notes which some of them are below, oldest first */
	const members = $derived<(Note | DeletedNote)[]>([...store.notes, ...thread.deleted].toSorted(oldest_first));
	/** The thread's notes in the order shown */
	const rows    = $derived<Nested<Note | DeletedNote>[]>(layout === "nest" ? nest(members, thread.orders) : members.map((note) => ({ note, depth: 0, level: 0 })));

	/** @returns the path of a note's page, showing its thread as this page does */
	function path_of(id: number): string {
		return layout === "nest" ? `${note_path(id)}?thread=nest` : note_path(id);
	}

	/**
	 * @param row a note, and how many notes above it it's nested under
	 * @param i   its index in the rows
	 * @returns what it replies to; null if the layout shows that, by nesting the
	 *          note under it or putting the note right after it, and in the flat
	 *          layout for a reply to the thread's root, as most notes are
	 */
	function context_of(row: Nested<Note | DeletedNote>, i: number): Note | "deleted" | null {
		const { note, depth } = row;
		if (note.parent_id === null || depth > 0 || note.parent_id === rows[i - 1]?.note.id || (layout === "flat" && note.parent_id === thread.root_id)) {
			return null;
		}
		return store.find(note.parent_id) ?? "deleted";
	}

	// The draft is the thread's, named by its first note; if that changes while
	// this page stays, as when it's deleted or moved, the draft goes along.
	// Before the composer's own effect, which loads the draft of the new name.
	let shown: { id: number; first: number } | null = null;
	$effect.pre(() => {
		const now = { id: note_id, first: thread.first.id };
		if (shown !== null && shown.id === now.id && shown.first !== now.first) {
			move_draft(`thread:${shown.first}`, `thread:${now.first}`);
		}
		shown = now;
	});

	// Show the note this page is about, unless it's shown first. After
	// SvelteKit's own scrolling, which would undo it; not when the thread
	// reloads, as after a delete; not on Back, Forward, or a reload, which
	// return to where the page was; and not when the page is shown again, as
	// when a search is left before it arrives, or its layout is switched.
	afterNavigate((navigation) => {
		const again = navigation.from?.url.pathname === navigation.to?.url.pathname;
		if (!is_return(navigation) && !again && rows[0]?.note.id !== note_id) {
			document.getElementById(`n${note_id}`)?.scrollIntoView({ block: "start" });
		}
	});

	/** The id of the note posted last from the box below the thread, or null */
	let posted = $state<number | null>(null);

	async function post(body: string): Promise<void> {
		// The page may show another thread by the time the server answers
		const shown_in = store;
		const result = await api<{ note: Note; related: Related }>("POST", "/api/notes", { body, thread_of: thread.root_id });
		shown_in.add(result.note, result.related);
		posted = result.note.id;
	}

	/**
	 * Deleting a note can leave notes above it with nothing below them to
	 * show, so the page reloads, and goes up the thread if the note it's about
	 * is one of those; or home, if the thread has no note left
	 */
	function deleted(): void {
		const whole = thread.previous_id === null && thread.next_id === null;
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

<div class={["thread", { nested: layout === "nest" }]}>
	{#if thread.previous_id !== null}
		<p class="more label">
			{thread.before} earlier notes:
			<a href={path_of(thread.previous_id)}>the ones before these</a> ·
			<a href={path_of(thread.first.id)}>the first</a>
		</p>
	{/if}
	{#each rows as row, i (row.note.id)}
		{#if "deleted" in row.note}
			<NoteFrame note={row.note} context={context_of(row, i)} focused={row.note.id === note_id} depth={row.depth} {path_of}>
				<p class="deleted label">Deleted</p>
			</NoteFrame>
		{:else}
			<NoteView
				note={row.note}
				{store}
				terms={[]}
				context={context_of(row, i)}
				focused={row.note.id === note_id}
				depth={row.depth}
				{path_of}
				onmoved={() => refreshAll()}
				ondeleted={deleted}
			/>
		{/if}
	{/each}
	{#if thread.next_id !== null}
		<p class="more label">
			{thread.after} later notes:
			<a href={path_of(thread.next_id)}>the ones after these</a> ·
			<a href={path_of(thread.end.id)}>the newest</a>
		</p>
	{/if}
	{#if store.last_added !== null && !store.notes.some((n) => n.id === store.last_added?.id)}
		<p class="more label">Posted, after the notes shown · <a href={path_of(store.last_added.id)}>see it</a></p>
	{:else if store.last_added !== null && store.last_added.id === posted && rows.at(-1)?.note.id !== posted}
		<!-- Nested under a note further up than the last, as it can be if the thread's root is deleted -->
		<p class="more label">Posted, further up · <a href="#n{posted}">see it</a></p>
	{/if}
</div>

<section class="continue">
	<!-- One draft for the thread, whichever of its notes the page is about -->
	<Composer draft_key="thread:{thread.first.id}" placeholder="Continue the thread" submit_label="Post" main onsubmit={post} url_of={(id) => store.url_of(id)} />
</section>

<style>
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
</style>
