<!-- Model-output: Claude Opus 5.5 -->
<script lang="ts" module>
	interface Insertable {
		insert(text: string): void;
	}

	/** The composer focused last, which QUOTE inserts into */
	let last_focused: Insertable | null = null;
	/** The page's main composer, which QUOTE inserts into when none was focused */
	let main_composer: Insertable | null = null;
	/** The drafts from which a main composer on this page is posting a note */
	const posting = new Set<string>();

	/** Put `text` on a line of its own in the composer used last, or the main one */
	export function insert_into_composer(text: string): void {
		(last_focused ?? main_composer)?.insert(text);
	}
</script>

<script lang="ts">
	import { onDestroy, tick, untrack, type Snippet } from "svelte";
	import { api } from "#lib/client/api.ts";
	import { join_drafts, load_draft, save_draft } from "#lib/client/drafts.ts";
	import { is_composing } from "#lib/client/keys.ts";
	import { excerpt, type Note, type NotesPage } from "#lib/note.ts";
	import { caret_in_query, insert_picked, picker_query, type PickerQuery } from "#lib/picker.ts";

	interface Props {
		/** Where the draft is saved, e.g. "new", "reply:12", "edit:12@3" */
		draft_key:    string;
		placeholder:  string;
		submit_label: string;
		/** For an edit, the text being edited; a saved draft takes precedence */
		initial?:     string;
		/** The page's main composer: `n` focuses it, and QUOTE falls back on it */
		main?:        boolean;
		autofocus?:   boolean;
		/** Called with the text; throw to keep the text and show the error */
		onsubmit:     (text: string) => Promise<void>;
		/** For a reply or an edit: called on Escape, or Cancel */
		oncancel?:    () => void;
		/** Called with the text as it changes, and as restored from a draft */
		ontext?:      (text: string) => void;
		/** Shown above the text, e.g. what it will reply to */
		header?:      Snippet;
		/** Makes the URL which refers to a note; without it, "[[" looks for nothing */
		url_of?:      (id: number) => string;
	}

	let { draft_key, placeholder, submit_label, initial = "", main = false, autofocus = false, onsubmit, oncancel, ontext, header, url_of }: Props = $props();

	// svelte-ignore state_referenced_locally
	let text = $state(initial);
	let busy = $state(false);
	let error = $state<string | null>(null);
	let textarea = $state<HTMLTextAreaElement>();

	const is_mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

	let destroyed = false;
	onDestroy(() => {
		destroyed = true;
	});

	/**
	 * @param key a main composer's draft key
	 * @returns where the note being posted from that draft is kept, until the server has it
	 */
	function posting_key(key: string): string {
		return `${key}~posting`;
	}

	/** Save the text as the draft, unless it's back to what it began as, and tell the page */
	function changed(): void {
		save_draft(draft_key, text === initial ? "" : text);
		ontext?.(text);
	}

	const self: Insertable = {
		insert(inserted: string) {
			const el = textarea;
			if (el === undefined) {
				return;
			}
			const at = el.selectionStart ?? text.length;
			const before = text.slice(0, at);
			const after = text.slice(at);
			const lead = before === "" || before.endsWith("\n") ? "" : "\n";
			const trail = after.startsWith("\n") ? "" : "\n";
			text = before + lead + inserted + trail + after;
			changed();
			const caret = (before + lead + inserted + trail).length;
			el.focus();
			// Once the textarea has the new text, but before the next keystroke can arrive
			void tick().then(() => el.setSelectionRange(caret, caret));
		},
	};

	/** Whether the draft has been restored once, which happens just after hydration */
	let restored = false;

	// Drafts live in the browser, so they're restored after hydration. A page
	// can reuse the composer for another draft, as when going from one thread
	// to another, so this runs again when draft_key changes.
	$effect(() => {
		const key = draft_key;
		untrack(() => {
			let draft = load_draft(key);
			// A note which was on its way when its page was left, as by a reload,
			// may not have arrived, and one which failed after the box moved on to
			// another draft didn't; it goes ahead of the draft
			const left = posting.has(key) ? null : load_draft(posting_key(key));
			if (left !== null) {
				draft = join_drafts(left, draft ?? "");
				if (save_draft(key, draft)) {
					save_draft(posting_key(key), "");
				}
			}
			if (restored || text === initial) {
				text = draft ?? initial;
			} else {
				// Typed before hydration, and so not saved yet; it goes ahead of any older draft
				if (draft !== null) {
					const caret = text.length;
					text = join_drafts(text, draft);
					void tick().then(() => textarea?.setSelectionRange(caret, caret));
				}
				save_draft(key, text);
			}
			restored = true;
			error = null;
			ontext?.(text);
		});
	});

	$effect(() => {
		if (main) {
			main_composer = self;
		}
		if (autofocus) {
			textarea?.focus();
		}
		return () => {
			if (main_composer === self) {
				main_composer = null;
			}
			if (last_focused === self) {
				last_focused = null;
			}
		};
	});

	// Grow with the text, up to most of the screen
	$effect(() => {
		void text;
		const el = textarea;
		if (el !== undefined) {
			el.style.height = "auto";
			el.style.height = `${el.scrollHeight + 2}px`;
		}
	});

	// "[[" and some words look for a note, whose URL replaces them when picked
	let picking = $state<PickerQuery | null>(null);
	let choices = $state<Note[]>([]);
	let choice  = $state(0);
	let picker_timer: ReturnType<typeof setTimeout> | undefined;
	let picker_asked = 0;

	function close_picker(): void {
		clearTimeout(picker_timer);
		picker_asked++;
		picking = null;
		choices = [];
	}

	function update_picker(): void {
		const caret = textarea?.selectionStart;
		const query = url_of === undefined || caret === undefined ? null : picker_query(text, caret);
		if (query?.query === picking?.query && query?.start === picking?.start) {
			return;
		}
		// The choices were for what was typed before
		close_picker();
		picking = query;
		if (query === null || query.query.trim().length < 2) {
			return;
		}
		picker_timer = setTimeout(async () => {
			const asked = ++picker_asked;
			try {
				const page = await api<NotesPage>("GET", `/api/notes?limit=6&q=${encodeURIComponent(query.query)}`);
				// A slower answer to what was typed before mustn't replace a newer one
				if (asked === picker_asked) {
					choices = page.notes;
					choice = 0;
				}
			} catch {
				// Nothing to pick from, then; the text is still there
			}
		}, 150);
	}

	/**
	 * After a click or a key which may have moved the caret without typing:
	 * within the query, the choices stay those for the whole query; elsewhere,
	 * the picker follows the caret.
	 */
	function caret_moved(): void {
		const caret = textarea?.selectionStart;
		if (picking !== null && caret !== undefined && caret_in_query(caret, picking) && text.startsWith("[[" + picking.query, picking.start)) {
			return;
		}
		update_picker();
	}

	async function pick(note: Note): Promise<void> {
		const el = textarea;
		if (picking === null || url_of === undefined || el === undefined) {
			return;
		}
		const result = insert_picked(text, picking, url_of(note.id));
		if (result === null) {
			close_picker();
			return;
		}
		text = result.text;
		changed();
		close_picker();
		el.focus();
		await tick();
		el.setSelectionRange(result.caret, result.caret);
	}

	/**
	 * Move through the picker's choices, pick one, or close it.
	 * @returns whether the key was the picker's, so that nothing else should act on it
	 */
	function handle_picker_key(event: KeyboardEvent): boolean {
		if (picking === null || choices.length === 0) {
			return false;
		}
		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			choice = (choice + (event.key === "ArrowDown" ? 1 : choices.length - 1)) % choices.length;
		} else if ((event.key === "Enter" && !event.ctrlKey && !event.metaKey) || event.key === "Tab") {
			void pick(choices[choice]!);
		} else if (event.key === "Escape") {
			close_picker();
		} else {
			return false;
		}
		event.preventDefault();
		return true;
	}

	function oninput(): void {
		changed();
		update_picker();
	}

	async function submit(): Promise<void> {
		if (busy || text.trim() === "") {
			return;
		}
		busy = true;
		error = null;
		// The page may give this composer another draft while the post is on its way
		const key = draft_key;
		const sent = text;
		if (main) {
			// The box takes the next note at once; the note on its way is kept aside
			posting.add(key);
			save_draft(posting_key(key), sent);
			text = "";
			changed();
			close_picker();
		}
		try {
			await onsubmit(sent);
			if (main) {
				save_draft(posting_key(key), "");
			} else {
				save_draft(key, "");
				if (draft_key === key) {
					text = "";
					ontext?.(text);
					close_picker();
				}
			}
		} catch (e) {
			// The note comes back ahead of what was typed since; if the box shows
			// another draft now, it comes back when its own draft is shown next
			if (main && draft_key === key && !destroyed) {
				text = join_drafts(sent, text);
				changed();
				close_picker();
				save_draft(posting_key(key), "");
			}
			error = e instanceof Error ? e.message : String(e);
		} finally {
			posting.delete(key);
			busy = false;
		}
	}

	/** What Post was pressed with last: "mouse", "touch", or "pen" */
	let pressed_with = "";

	function submit_form(event: SubmitEvent): void {
		event.preventDefault();
		// The next note is typed in the box: a button with the focus would lose
		// it once disabled, and a click brings the focus here from wherever it
		// was. A tap doesn't, as that would raise a keyboard which was put away.
		if (event.submitter === document.activeElement || pressed_with === "mouse") {
			textarea?.focus();
		}
		void submit();
	}

	function onfocus(): void {
		last_focused = self;
	}

	function onkeydown(event: KeyboardEvent): void {
		if (is_composing(event) || handle_picker_key(event)) {
			return;
		}
		if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
			event.preventDefault();
			void submit();
		} else if (event.key === "Escape") {
			event.preventDefault();
			if (oncancel) {
				oncancel();
			} else {
				textarea?.blur();
			}
		}
	}
</script>

<form class="composer" onsubmit={submit_form}>
	{@render header?.()}
	<textarea
		bind:this={textarea}
		bind:value={text}
		{placeholder}
		rows={main ? 3 : 2}
		readonly={busy && !main}
		autocomplete="off"
		data-main-composer={main ? "" : undefined}
		{oninput}
		onclick={caret_moved}
		onkeyup={caret_moved}
		onblur={close_picker}
		{onfocus}
		{onkeydown}
	></textarea>
	{#if picking !== null && choices.length > 0}
		<ul class="picker" role="listbox" aria-label="Notes to refer to">
			{#each choices as note, i (note.id)}
				<li role="option" aria-selected={i === choice}>
					<!-- mousedown would take the focus from the text, and close the list -->
					<button type="button" onmousedown={(e) => e.preventDefault()} onclick={() => pick(note)}>{excerpt(note.body, 100)}</button>
				</li>
			{/each}
		</ul>
	{/if}
	<div class="row">
		{#if error}
			<span class="error">{error}</span>
		{/if}
		<span class="hint label">{is_mac ? "⌘" : "Ctrl"}+Enter</span>
		{#if oncancel}
			<button type="button" class="label-button" onclick={oncancel}>Cancel</button>
		{/if}
		<!-- mousedown would take the focus from the text, where the next note is typed -->
		<button type="submit" disabled={busy || text.trim() === ""} onpointerdown={(e) => (pressed_with = e.pointerType)} onmousedown={(e) => e.preventDefault()}>{busy ? "…" : submit_label}</button>
	</div>
</form>

<style>
	.composer {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	textarea {
		width: 100%;
		max-height: 70dvh;
		resize: none;
		line-height: 1.45;
		overflow-wrap: anywhere;
	}

	.picker {
		list-style: none;
		margin: -6px 0 0;
		padding: 4px 0;
		border: 1px solid var(--rule-strong);
		border-top: none;
	}

	.picker button {
		display: block;
		width: 100%;
		text-align: left;
		border: none;
		padding: 6px 10px;
		font-size: 14px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.picker [aria-selected="true"] button {
		background-color: var(--tint);
	}

	.row {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 16px;
		min-height: 32px;
	}

	.error {
		margin-right: auto;
		font-size: 14px;
	}

	.hint {
		color: var(--text-muted);
	}

	/* No keyboard shortcuts to hint at on a phone */
	@media (hover: none) {
		.hint {
			display: none;
		}
	}
</style>
