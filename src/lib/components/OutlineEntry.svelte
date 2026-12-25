<script lang="ts">
	import type { Snippet } from "svelte";
	import type { Outline } from "#lib/client/outline.svelte.ts";
	import type { Row } from "#lib/folding.ts";
	import { render_entry } from "#lib/heading.ts";
	import NoteBody from "./NoteBody.svelte";
	import TextBox from "./TextBox.svelte";

	// An entry of an outline: its heading and text, or the box in which it's
	// edited, and maybe a row of buttons under it.

	interface Props {
		row:      Row;
		outline:  Outline;
		/** Shown under it, if anything */
		buttons?: Snippet | undefined;
		/** Called after the entry or its marker was clicked */
		onclicked: () => void;
	}

	let { row, outline, buttons, onclicked }: Props = $props();

	const { id } = $derived(row);
	const note     = $derived(outline.note_of(id));
	const parts    = $derived(note === undefined ? null : render_entry(note.body, note.format, outline.store.render_ctx));
	const editing  = $derived(outline.editing?.id === id ? outline.editing : null);
	const selected = $derived(outline.selected_ids.has(id));
	const has_text = $derived(parts !== null && parts.text.length > 0);
	const text_hidden = $derived(has_text && outline.folds.text.has(id));
	const has_hidden  = $derived(text_hidden || (row.has_children && outline.folds.below.has(id)));

	/** Null again once the entry isn't edited any more */
	let box = $state<TextBox | null>(null);

	// Begin to edit, or put the caret where a command wants it
	$effect(() => {
		if (editing !== null && box) {
			box.focus();
			void box.set_caret(editing.caret);
		}
	});

	// Moving the row takes the focus from the box
	$effect(() => {
		void outline.entries;
		if (box && !box.has_focus()) {
			box.focus();
		}
	});

	function onclick(event: MouseEvent): void {
		const target = event.target as Element;
		// A link opens, and text which was just selected stays selected
		if (target.closest("a, button, summary, textarea") !== null || getSelection()?.type === "Range") {
			return;
		}
		// Only another click on the heading edits; one in the text may be for selecting some of it
		if (!selected || target.closest(".text") === null) {
			outline.click(id);
		}
		onclicked();
	}

	/** Keep a press on a button from taking the focus from the text or the outline */
	function keep_focus(event: MouseEvent): void {
		event.preventDefault();
	}
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -- the outline handles the keys, as it has the focus -->
<div
	class={["row", { selected, state_over: parts?.state === "DONE" || parts?.state === "CANCELED", root: row.level === 0 }]}
	style:--level={row.level}
	id="entry{id}"
	role="treeitem"
	aria-level={row.depth + 1}
	aria-expanded={has_text || row.has_children ? !has_hidden : undefined}
	aria-selected={selected}
	tabindex="-1"
	{onclick}
>
	<button type="button" class="marker" tabindex="-1" aria-hidden="true" onmousedown={keep_focus} onclick={() => {
		outline.click_marker(id);
		onclicked();
	}}>{has_hidden ? "▸" : has_text || row.has_children ? "▾" : "•"}</button>
	<div class="content">
		{#if editing !== null}
			<div class="box">
				<TextBox bind:this={box} bind:text={outline.text} label="Entry" rows={1} url_of={(note_id) => outline.store.url_of(note_id)} onchange={() => outline.typed()} />
			</div>
			{#if editing.draft !== "none"}
				<p class="draft label">
					{editing.draft === "left" ? "From a draft" : "The entry was changed since you began this draft, so it isn't saved"}
					{#if editing.draft === "stale"}
						<button type="button" class="label-button ink-edit" onmousedown={keep_focus} onclick={() => outline.replace()}>Replace</button>
					{/if}
					<button type="button" class="label-button ink-danger" tabindex={editing.draft === "stale" ? 0 : -1} onmousedown={keep_focus} onclick={() => outline.discard()}>Discard</button>
				</p>
			{/if}
		{/if}
		{#if note === undefined || parts === null}
			<p class="heading deleted label">Deleted</p>
		{:else if editing === null || editing.draft === "stale"}
			<p class="heading">
				{#if parts.state !== null}
					<span class={["state", "label", { open: parts.state === "TODO" }]}>{parts.state}</span>
				{/if}
				{#if parts.heading.trim() !== "" || parts.state === null}
					<span>{@html parts.heading.trim() === "" ? "…" : parts.heading}</span>
				{/if}
				{#if has_hidden}<span class="more" aria-hidden="true">…</span>{/if}
				{#if outline.is_drafted(id) && editing === null}<span class="drafted label">draft</span>{/if}
			</p>
			{#if has_text && (!text_hidden || editing !== null)}
				<div class="text">
					<NoteBody {note} segments={parts.text} store={outline.store} ancestors={[]} terms={[]} />
				</div>
			{/if}
		{/if}
		{@render buttons?.()}
	</div>
</div>

<style>
	.row {
		--step: 22px;
		display: flex;
		align-items: baseline;
		position: relative;
		/* Across the gutters, where the selected one is tinted */
		margin: 0 calc(-1 * var(--gutter));
		/* Deep down, it keeps a width to read */
		padding: 3px var(--gutter) 3px calc(var(--gutter) + min(var(--level) * var(--step), 50%));
		/* Clear of the line at the bottom of the window */
		scroll-margin-bottom: 4rem;
		outline: none;
	}

	@media (max-width: 719px) {
		.row {
			--step: 14px;
		}
	}

	.selected {
		background-color: var(--tint);
	}

	.selected::before {
		content: "";
		position: absolute;
		left: 0;
		top: 0;
		bottom: 0;
		width: 2px;
		background-color: var(--accent);
	}

	/* Without the focus, the keys aren't the outline's */
	:global([role=tree]:not(:focus-within)) .selected {
		background-color: transparent;
	}

	:global([role=tree]:not(:focus-within)) .selected::before {
		background-color: var(--rule-strong);
	}

	.marker {
		flex: none;
		width: 24px;
		margin-left: -6px;
		padding: 0;
		border: none;
		background: none;
		color: var(--text-muted);
		-webkit-text-fill-color: var(--text-muted);
		text-align: center;
	}

	@media (pointer: coarse) {
		.marker {
			padding: 8px 0;
			margin-top: -8px;
			margin-bottom: -8px;
		}
	}

	.marker:hover {
		color: var(--accent);
		-webkit-text-fill-color: var(--accent);
	}

	.content {
		flex: 1;
		min-width: 0;
	}

	.heading {
		margin: 0;
		overflow-wrap: anywhere;
		cursor: pointer;
	}

	.heading :global(img) {
		max-width: 100%;
	}

	.root .heading {
		font-weight: 600;
	}

	.heading :global(a:visited) {
		color: var(--visited);
	}

	.state {
		margin-right: 4px;
		color: var(--text-muted);
	}

	.state.open {
		color: var(--accent);
	}

	.state_over .heading,
	.more,
	.deleted {
		color: var(--text-muted);
	}

	.drafted {
		margin-left: 8px;
		color: var(--edit);
	}

	.text {
		margin: 2px 0 6px;
	}

	.box {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.draft {
		margin: 4px 0;
		color: var(--text-muted);
	}

	.draft button {
		margin-left: 12px;
	}
</style>
