<!-- Model-output: Claude Opus 5.5 -->
<script lang="ts">
	import type { NoteStore } from "#lib/client/store.svelte.ts";
	import { note_path } from "#lib/note.ts";
	import NoteBody from "./NoteBody.svelte";
	import Time from "./Time.svelte";

	/** How deep embeds nest; the server sends the notes for this many levels */
	const MAX_DEPTH = 2;

	interface Props {
		note_id:   number;
		/** The URL as the note has it */
		url:       string;
		store:     NoteStore;
		/** The ids of the notes this one is embedded in, outermost first */
		ancestors: number[];
		terms:     string[];
	}

	let { note_id, url, store, ancestors, terms }: Props = $props();

	const note = $derived(store.find(note_id));
	// The page's own note is ancestors[0]; each later one is an embed's
	const as_link = $derived(ancestors.length > MAX_DEPTH || ancestors.includes(note_id));
</script>

{#if as_link}
	<p><a href={note_path(note_id)}>{url}</a></p>
{:else if note === undefined}
	<div class="embed unavailable">This note is unavailable.</div>
{:else}
	<div class="embed">
		<NoteBody {note} {store} {ancestors} {terms} />
		<div class="meta label">
			<a href={note_path(note.id)}><Time iso={note.birth_time} /></a>
			{#if note.reply_count > 0}
				<a href={note_path(note.id)}>{note.reply_count} {note.reply_count === 1 ? "reply" : "replies"}</a>
			{/if}
		</div>
	</div>
{/if}

<style>
	.embed {
		margin: 4px 0 10px;
		padding: 2px 0 2px 12px;
		border-left: 2px solid var(--rule-strong);
	}

	.unavailable {
		color: var(--text-muted);
		font-style: italic;
	}

	.meta {
		display: flex;
		gap: 12px;
		margin-top: 4px;
	}

	.meta a {
		color: var(--text-muted);
		text-decoration: none;
	}

	.meta a:hover {
		color: var(--accent);
	}
</style>
