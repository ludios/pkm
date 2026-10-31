<!-- Model-output: Claude Opus 5.5 -->
<script lang="ts">
	import { ApiError, api } from "#lib/client/api.ts";
	import { load_draft, saved_drafts } from "#lib/client/drafts.ts";
	import type { NoteStore } from "#lib/client/store.svelte.ts";
	import { excerpt, note_path, revisions_path, type Note, type Related } from "#lib/note.ts";
	import { parse_typed_note } from "#lib/refs.ts";
	import Composer, { insert_into_composer } from "./Composer.svelte";
	import NoteBody from "./NoteBody.svelte";
	import Time from "./Time.svelte";

	interface Props {
		note:     Note;
		store:    NoteStore;
		/** What the note replies to, shown above it: a note, "missing" if it's gone, or null to show nothing */
		context:  Note | "missing" | null;
		/** The note a thread page is about */
		focused?: boolean;
		/** How many notes above it it's nested under, a step in for each */
		depth?:   number;
		/** @returns the path of the page of a note of its thread, for its links to itself and what it replies to */
		path_of?: (id: number) => string;
		/** A search's terms, to mark */
		terms:    string[];
		/** Called after the note moved, e.g. so a thread page can reload */
		onmoved?:   () => void;
		/** Called after the note was deleted */
		ondeleted?: () => void;
	}

	let { note, store, context, focused = false, depth = 0, path_of = note_path, terms, onmoved, ondeleted }: Props = $props();

	let replying = $state(false);
	let editing  = $state(false);
	let moving   = $state(false);
	/** The reply just posted from here, shown as a link where the timeline wouldn't show it nearby */
	let replied  = $state<number | null>(null);
	let move_target = $state("");
	let action_error = $state<string | null>(null);
	/** The revision an edit is based on; a conflict moves it to the current one */
	let base_revision = $state(0);
	/**
	 * The revision the edit started from, which names its draft, so that an
	 * edit left unsaved goes on from the revision it began at
	 */
	let started_from = $state(0);

	/** Whether a reply to the note was begun and left unsent */
	const reply_drafted = $derived(saved_drafts.has(`reply:${note.id}`));
	/** An edit's draft is named by this and the revision it began at */
	const edit_prefix = $derived(`edit:${note.id}@`);
	/** The revision which the newest edit left unsaved began from, or null if there's none */
	const edit_drafted = $derived.by(() => {
		const revisions = saved_drafts.starting_with(edit_prefix).map((key) => Number(key.slice(edit_prefix.length))).filter(Number.isInteger);
		return revisions.length === 0 ? null : Math.max(...revisions);
	});

	async function reply(body: string): Promise<void> {
		const result = await api<{ note: Note; related: Related }>("POST", "/api/notes", { body, parent_id: note.id });
		store.add(result.note, result.related);
		replying = false;
		replied = result.note.id;
	}

	function stop_editing(): void {
		editing = false;
		moving = false;
	}

	function toggle_moving(): void {
		moving = !moving;
	}

	function toggle_replying(): void {
		replying = !replying;
	}

	function stop_replying(): void {
		replying = false;
	}

	function submit_move(event: SubmitEvent): void {
		event.preventDefault();
		void move();
	}

	function start_editing(): void {
		// An edit left unsaved goes on from where it began, so that if the note
		// changed since, saving it says so rather than replacing that unseen;
		// unless another tab has saved or emptied it since this page heard
		started_from = edit_drafted !== null && load_draft(edit_prefix + edit_drafted) !== null ? edit_drafted : note.revision;
		base_revision = started_from;
		editing = true;
		replying = false;
	}

	async function save(body: string): Promise<void> {
		try {
			const result = await api<{ note: Note; related: Related }>("PATCH", `/api/notes/${note.id}`, { body, expected_revision: base_revision });
			store.update(result.note, result.related);
			editing = false;
			moving = false;
		} catch (e) {
			if (e instanceof ApiError && e.status === 409) {
				const current = e.body["current"] as Note;
				base_revision = current.revision;
				throw new Error(`This note was changed elsewhere (now revision ${current.revision}); saving again replaces that.`, { cause: e });
			}
			throw e;
		}
	}

	/** @returns the id of the note which `target` names, null for none, or "invalid" */
	function parse_target(target: string): number | null | "invalid" {
		return target.trim() === "" ? null : parse_typed_note(target) ?? "invalid";
	}

	async function move(): Promise<void> {
		action_error = null;
		const parent_id = parse_target(move_target);
		if (parent_id === "invalid") {
			action_error = "Give a note's id or URL, or nothing to make it start a thread.";
			return;
		}
		try {
			const result = await api<{ note: Note; related: Related }>("PATCH", `/api/notes/${note.id}`, { parent_id });
			store.update(result.note, result.related);
			moving = false;
			editing = false;
			onmoved?.();
		} catch (e) {
			action_error = e instanceof Error ? e.message : String(e);
		}
	}

	async function remove(): Promise<void> {
		const replies = note.reply_count === 1 ? "Its reply" : `Its ${note.reply_count} replies`;
		const fate    = note.parent_id === null ? `will${note.reply_count === 1 ? "" : " each"} start a thread` : "will move up to what it replies to";
		if (!confirm(note.reply_count === 0 ? "Delete this note?" : `Delete this note? ${replies} ${fate}.`)) {
			return;
		}
		action_error = null;
		try {
			const { parent_id, related } = await api<{ parent_id: number | null; related: Related }>("DELETE", `/api/notes/${note.id}`);
			store.remove(note.id, parent_id, related);
			ondeleted?.();
		} catch (e) {
			action_error = e instanceof Error ? e.message : String(e);
		}
	}
</script>

<article class="note" class:focused class:nested={depth > 0} style:--depth={depth} id="n{note.id}">
	{#if context === "missing"}
		<div class="context">↳ replying to a note which is gone</div>
	{:else if context !== null}
		<a class="context" href={path_of(context.id)}>↳ {excerpt(context.body) || "…"}</a>
	{/if}

	{#if editing}
		<Composer
			draft_key={edit_prefix + started_from}
			placeholder="Edit the note"
			submit_label="Save"
			initial={note.body}
			autofocus
			onsubmit={save}
			url_of={(id) => store.url_of(id)}
			oncancel={stop_editing}
		/>
		<div class="actions label">
			<button type="button" class="label-button ink-edit" onclick={toggle_moving}>Move</button>
		</div>
		{#if moving}
			<form class="move" onsubmit={submit_move}>
				<input type="text" bind:value={move_target} placeholder="Reply to: a note's id or URL; empty to start a thread" autocapitalize="none" spellcheck="false" />
				<button type="submit">Move</button>
			</form>
		{/if}
	{:else}
		<NoteBody {note} {store} ancestors={[]} {terms} />
	{/if}

	{#if !editing}
		<div class="meta label">
			<a class="time" href={path_of(note.id)} data-key="o"><Time iso={note.birth_time} full={focused} /></a>
			{#if note.agent !== null}
				<span class="agent">by {note.agent}</span>
			{/if}
			{#if note.revision > 1}
				<a class="edited" href={revisions_path(note.id)}>Edited</a>
			{/if}
			{#if note.orig !== null}
				<a class="orig" href={note.orig} target="_blank" rel="noopener noreferrer">Orig</a>
			{/if}
			{#if note.reply_count > 0 && store.options.order === "newest"}
				<a class="replies" href={note_path(note.id)}>{note.reply_count} {note.reply_count === 1 ? "reply" : "replies"}</a>
			{/if}
			<span class="actions">
				<button type="button" class="label-button ink-link" data-key="r" onclick={toggle_replying}>Reply{reply_drafted && !replying ? " · draft" : ""}</button>
				<button type="button" class="label-button ink-quote" data-key="q" onclick={() => insert_into_composer(store.url_of(note.id))}>Quote</button>
				<button type="button" class="label-button ink-edit" data-key="e" onclick={start_editing}>Edit{edit_drafted === null ? "" : " · draft"}</button>
				<!-- Not while a reply to the note is being written or sent -->
				<button type="button" class="label-button ink-danger" disabled={replying} onclick={remove}>Delete</button>
			</span>
		</div>
	{/if}

	{#if action_error}
		<p class="error">{action_error}</p>
	{/if}

	{#if replying}
		<div class="reply">
			<Composer
				draft_key="reply:{note.id}"
				placeholder="Reply"
				submit_label="Reply"
				autofocus
				onsubmit={reply}
				url_of={(id) => store.url_of(id)}
				oncancel={stop_replying}
			/>
		</div>
	{:else if replied !== null && store.options.order === "newest"}
		<p class="replied label">Replied · <a href={note_path(replied)}>see it in the thread</a></p>
	{/if}
</article>

<style>
	.note {
		/* Nested under `--depth` notes, a step in for each */
		--step:   16px;
		--indent: calc(var(--depth) * var(--step));
		position: relative;
		margin-left: var(--indent);
		padding: 14px 0 10px;
		border-bottom: 1px solid var(--rule);
	}

	/* Deep down, it keeps a width to read, and runs out past the right */
	.nested {
		min-width: max(16rem, 50%);
	}

	/* A hairline down from each note it's nested under, through its own bottom rule */
	.nested::after {
		content: "";
		position: absolute;
		top: 0;
		bottom: -1px;
		left: calc(-1 * var(--indent));
		width: var(--indent);
		background-image: repeating-linear-gradient(to right, var(--rule) 0 1px, transparent 1px var(--step));
		pointer-events: none;
	}

	/* Chosen with j and k (see +layout.svelte): a bar in the gutter, inset from the rules */
	.note:global([data-selected])::before {
		content: "";
		position: absolute;
		left: -12px;
		top: 14px;
		bottom: 10px;
		width: 2px;
		background-color: var(--accent);
	}

	.focused {
		background-color: var(--tint);
		margin-left: calc(var(--indent) - var(--gutter));
		margin-right: calc(-1 * var(--gutter));
		padding-left: var(--gutter);
		padding-right: var(--gutter);
	}

	.focused.nested::after {
		left: calc(var(--gutter) - var(--indent));
	}

	/* Its text is a gutter in, so its bar is too, inside the tint */
	.focused:global([data-selected])::before {
		left: calc(var(--gutter) - 12px);
	}

	.context {
		display: block;
		margin-bottom: 4px;
		font-size: 14px;
		color: var(--text-muted);
		text-decoration: none;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	a.context:hover {
		color: var(--accent);
	}

	.meta {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0 16px;
		margin-top: 6px;
		color: var(--text-muted);
	}

	.meta a {
		color: var(--text-muted);
		text-decoration: none;
	}

	.meta a:hover {
		text-decoration: underline;
	}

	/* What says where the note came from or went, each in its role's hue */
	.meta .agent {
		color: var(--agent);
	}

	.meta .edited {
		color: var(--edit);
	}

	.meta :is(.orig, .replies) {
		color: var(--link);
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0 16px;
		margin-left: auto;
	}

	.reply {
		margin: 8px 0 4px;
	}

	.move {
		display: flex;
		gap: 8px;
		margin: 4px 0 8px;
	}

	.move input {
		flex: 1;
		min-width: 0;
	}

	.replied {
		margin: 6px 0 0;
		color: var(--text-muted);
	}

	.error {
		margin: 6px 0 0;
		font-size: 14px;
	}
</style>
