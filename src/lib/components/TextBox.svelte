<script lang="ts">
	import { tick } from "svelte";
	import { api } from "#lib/client/api.ts";
	import { forget, set_last_focused, set_main, type Insertable } from "#lib/client/insert.ts";
	import { is_composing } from "#lib/client/keys.ts";
	import { excerpt, type Note, type NotesPage } from "#lib/note.ts";
	import { caret_in_query, insert_picked, picker_query, type PickerQuery } from "#lib/picker.ts";

	// A textarea which grows with its text, takes in what QUOTE sends, and
	// looks for a note to refer to after "[[".

	interface Props {
		text:         string;
		placeholder?: string;
		/** What the box is for, for a screen reader, if no placeholder says so */
		label?:       string;
		/** How many lines it's high at least */
		rows?:        number;
		readonly?:    boolean;
		/** The page's main box: `n` focuses it, and QUOTE falls back on it */
		main?:        boolean;
		/** Makes the URL which refers to a note; without it, "[[" looks for nothing */
		url_of?:      ((id: number) => string) | undefined;
		/** Called after the text changed here: typed, picked, or inserted */
		onchange:     () => void;
		/** Called for a key which neither an input method nor the "[[" list uses */
		onkeydown?:   (event: KeyboardEvent) => void;
	}

	let { text = $bindable(), placeholder, label, rows = 2, readonly = false, main = false, url_of, onchange, onkeydown }: Props = $props();

	let textarea = $state<HTMLTextAreaElement>();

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
			onchange();
			el.focus();
			void set_caret((before + lead + inserted + trail).length);
		},
	};

	$effect(() => {
		if (main) {
			set_main(self);
		}
		return () => forget(self);
	});

	export function focus(): void {
		textarea?.focus();
	}

	export function blur(): void {
		textarea?.blur();
	}

	/** @returns whether the box has the focus */
	export function has_focus(): boolean {
		return textarea !== undefined && document.activeElement === textarea;
	}

	/** @returns where the selection starts and ends; the same place if it's only a caret */
	export function selection(): [start: number, end: number] {
		return [textarea?.selectionStart ?? text.length, textarea?.selectionEnd ?? text.length];
	}

	/** Put the caret at `at` once the textarea has the text as it is now, but before the next keystroke can arrive */
	export async function set_caret(at: number): Promise<void> {
		await tick();
		textarea?.setSelectionRange(at, at);
	}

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

	/** Close the list of notes to refer to, as when the text is replaced */
	export function close_picker(): void {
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
		if (picking === null || url_of === undefined || textarea === undefined) {
			return;
		}
		const result = insert_picked(text, picking, url_of(note.id));
		close_picker();
		if (result === null) {
			return;
		}
		text = result.text;
		onchange();
		textarea.focus();
		await set_caret(result.caret);
	}

	/**
	 * Move through the picker's choices, pick one, or close it.
	 * @returns whether the key was the picker's, so that nothing else should act on it
	 */
	function handle_picker_key(event: KeyboardEvent): boolean {
		if (picking === null || choices.length === 0 || event.altKey) {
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
		onchange();
		update_picker();
	}

	function handle_key(event: KeyboardEvent): void {
		if (!is_composing(event) && !handle_picker_key(event)) {
			onkeydown?.(event);
		}
	}
</script>

<textarea
	bind:this={textarea}
	bind:value={text}
	{placeholder}
	aria-label={label}
	{rows}
	{readonly}
	autocomplete="off"
	data-main-composer={main ? "" : undefined}
	{oninput}
	onclick={caret_moved}
	onkeyup={caret_moved}
	onblur={close_picker}
	onfocus={() => set_last_focused(self)}
	onkeydown={handle_key}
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

<style>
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
</style>
