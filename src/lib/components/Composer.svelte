<!-- Model-output: Claude Opus 5.5 -->
<script lang="ts" module>
	interface Insertable {
		insert(text: string): void;
	}

	/** The composer focused last, which QUOTE inserts into */
	let last_focused: Insertable | null = null;
	/** The page's main composer, which QUOTE inserts into when none was focused */
	let main_composer: Insertable | null = null;

	/** Put `text` on a line of its own in the composer used last, or the main one */
	export function insert_into_composer(text: string): void {
		(last_focused ?? main_composer)?.insert(text);
	}
</script>

<script lang="ts">
	import { tick, untrack, type Snippet } from "svelte";
	import { load_draft, save_draft } from "#lib/client/drafts.ts";

	interface Props {
		/** Where the draft is saved, e.g. "new", "reply:12", "edit:12" */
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
	}

	let { draft_key, placeholder, submit_label, initial = "", main = false, autofocus = false, onsubmit, oncancel, ontext, header }: Props = $props();

	// svelte-ignore state_referenced_locally
	let text = $state(initial);
	let busy = $state(false);
	let error = $state<string | null>(null);
	let textarea = $state<HTMLTextAreaElement>();

	const is_mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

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

	// Drafts live in the browser, so they're restored after hydration. A page
	// can reuse the composer for another draft, as when going from one thread
	// to another, so this runs again when draft_key changes.
	$effect(() => {
		const key = draft_key;
		untrack(() => {
			text = load_draft(key) ?? initial;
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

	function changed(): void {
		save_draft(draft_key, text);
		ontext?.(text);
	}

	async function submit(): Promise<void> {
		if (busy || text.trim() === "") {
			return;
		}
		busy = true;
		error = null;
		// The page may give this composer another draft while the post is on its way
		const key = draft_key;
		try {
			await onsubmit(text);
			save_draft(key, "");
			if (draft_key === key) {
				text = "";
				ontext?.(text);
			}
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			busy = false;
		}
	}

	function onformsubmit(event: SubmitEvent): void {
		event.preventDefault();
		void submit();
	}

	function onfocus(): void {
		last_focused = self;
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
				textarea?.blur();
			}
		}
	}
</script>

<form class="composer" onsubmit={onformsubmit}>
	{@render header?.()}
	<textarea
		bind:this={textarea}
		bind:value={text}
		{placeholder}
		rows={main ? 3 : 2}
		readonly={busy}
		data-main-composer={main ? "" : undefined}
		oninput={changed}
		{onfocus}
		{onkeydown}
	></textarea>
	<div class="row">
		{#if error}
			<span class="error">{error}</span>
		{/if}
		<span class="hint label">{is_mac ? "⌘" : "Ctrl"}+Enter</span>
		{#if oncancel}
			<button type="button" class="label-button" onclick={oncancel}>Cancel</button>
		{/if}
		<button type="submit" disabled={busy || text.trim() === ""}>{busy ? "…" : submit_label}</button>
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
