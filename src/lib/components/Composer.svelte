<script lang="ts" module>
	/** The drafts from which a main composer on this page is posting a note */
	const posting = new Set<string>();
</script>

<script lang="ts">
	import { onDestroy, untrack, type Snippet } from "svelte";
	import { join_drafts, load_draft, save_draft } from "#lib/client/drafts.ts";
	import { mod_key } from "#lib/client/keys.ts";
	import TextBox from "./TextBox.svelte";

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
	let box = $state<TextBox>();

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
					void box?.set_caret(caret);
				}
				save_draft(key, text);
			}
			restored = true;
			error = null;
			ontext?.(text);
		});
	});

	$effect(() => {
		if (autofocus) {
			box?.focus();
		}
	});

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
			box?.close_picker();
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
					box?.close_picker();
				}
			}
		} catch (e) {
			// The note comes back ahead of what was typed since; if the box shows
			// another draft now, it comes back when its own draft is shown next
			if (main && draft_key === key && !destroyed) {
				text = join_drafts(sent, text);
				changed();
				box?.close_picker();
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
			box?.focus();
		}
		void submit();
	}

	function onkeydown(event: KeyboardEvent): void {
		if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
			event.preventDefault();
			void submit();
		} else if (event.key === "Escape") {
			event.preventDefault();
			if (oncancel) {
				oncancel();
			} else {
				box?.blur();
			}
		}
	}
</script>

<form class="composer" onsubmit={submit_form}>
	{@render header?.()}
	<TextBox bind:this={box} bind:text {placeholder} rows={main ? 3 : 2} readonly={busy && !main} {main} {url_of} onchange={changed} {onkeydown} />
	<div class="row">
		{#if error}
			<span class="error">{error}</span>
		{/if}
		<span class="hint label">{mod_key}+Enter</span>
		{#if oncancel}
			<button type="button" class="label-button ink-muted" onclick={oncancel}>Cancel</button>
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
