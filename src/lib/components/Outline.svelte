<script lang="ts">
	import { onMount, flushSync, tick } from "svelte";
	import { afterNavigate, beforeNavigate, goto, snapshot } from "$app/navigation";
	import { api } from "#lib/client/api.ts";
	import { forget, set_main, type Insertable } from "#lib/client/insert.ts";
	import { is_composing, mod_key } from "#lib/client/keys.ts";
	import { is_return } from "#lib/client/navigation.ts";
	import { Outline } from "#lib/client/outline.svelte.ts";
	import { command_of, repeats, type OutlineCommand } from "#lib/client/outline_keys.ts";
	import type { TodoState } from "#lib/heading.ts";
	import { excerpt, note_path } from "#lib/note.ts";
	import type { OutlineAnswer, OutlinePage } from "#lib/outline.ts";
	import OutlineEntry from "./OutlineEntry.svelte";

	// A thread as an outline, edited in place with org-mode's keys. See
	// docs/outline.md.

	interface Props {
		/** The outline as the page was loaded with; a later one is ignored, as this one has what was done since */
		page:        OutlinePage;
		/** The note which the page is about */
		note_id:     number;
		/** Origins whose /n/<id> URLs are notes */
		origins:     string[];
		/** The origin to make notes' URLs with */
		link_origin: string;
	}

	let { page, note_id, origins, link_origin }: Props = $props();

	/** How long to wait for an answer */
	const TIMEOUT_MS = 15_000;

	// svelte-ignore state_referenced_locally
	const outline = new Outline(page, note_id, {
		origins,
		link_origin,
		transport: {
			load:   (id) => api<OutlinePage>("GET", `/api/outline?note=${id}`, undefined, AbortSignal.timeout(TIMEOUT_MS)),
			change: (change) => api<OutlineAnswer>("POST", "/api/outline", change, AbortSignal.timeout(TIMEOUT_MS)),
		},
		confirm:   (question) => confirm(question),
		onemptied: () => void goto("/", { replace: true }),
	});

	/** Null again once the page is left */
	let tree = $state<HTMLElement | null>(null);
	/** Whether the focus is in the outline, or was until the element which had it went away */
	let inside = false;
	/** Whether what only this browser knows, such as what's folded, is shown */
	let restored = $state(false);
	/** The key whose repeats do nothing until it's let go, as it did something else at first */
	let spent: string | null = null;

	/** Whether the owner clicked or tapped last, rather than press a key: then the selected entry has buttons under it */
	let pointing = $state(false);

	const BUTTONS: { command: OutlineCommand; text: string; label?: string; ink?: string }[] = [
		{ command: "promote_subtree", text: "←", label: "Promote" },
		{ command: "demote_subtree",  text: "→", label: "Demote" },
		{ command: "move_up",         text: "↑", label: "Move up" },
		{ command: "move_down",       text: "↓", label: "Move down" },
		{ command: "todo",            text: "Todo" },
		{ command: "add_after",       text: "New" },
		{ command: "remove",          text: "Delete", ink: "ink-danger" },
		{ command: "undo",            text: "Undo",   ink: "ink-muted" },
	];

	/** What a key after `t`, or a button, makes of the selected entries */
	const STATES: { key: string; name: string; state: TodoState | null; text: string }[] = [
		{ key: "t", name: "t",     state: "TODO",     text: "Todo" },
		{ key: "d", name: "d",     state: "DONE",     text: "Done" },
		{ key: "c", name: "c",     state: "CANCELED", text: "Canceled" },
		{ key: " ", name: "Space", state: null,       text: "None" },
	];

	/** The page's own note, or the root once that's deleted, as the URL then is the root's */
	const focused = $derived(outline.note_of(note_id) ?? outline.note_of(outline.root_id));
	const line = $derived(outline.queue.trouble ?? outline.message?.text ?? null);
	/** Whether the line at the bottom shows the TODO states, and not the buttons under the entry, which an iPhone's keyboard doesn't cover */
	const choosing_by_key = $derived(outline.choosing_todo && !pointing);

	/** What QUOTE puts text into when no entry is being edited */
	const last_child: Insertable = { insert: (text) => outline.add_last(text) };

	onMount(() => {
		outline.restore();
		restored = true;
		pointing = matchMedia("(hover: none)").matches;
		set_main(last_child);
		return () => forget(last_child);
	});

	// Back, Forward, and a reload select what was selected
	snapshot<number | null>({
		capture: () => outline.saved_id(outline.selection.head),
		restore: (id) => {
			if (id !== null) {
				outline.come_back_to(id);
			}
		},
	});

	// When an entry is no longer edited, the focus which its box had is the outline's
	$effect(() => {
		if (outline.editing === null && inside && document.activeElement === document.body) {
			tree?.focus({ preventScroll: true });
		}
	});

	// A reload of a page about an entry which is gone would leave the outline
	$effect(() => {
		if (!outline.entries.some((e) => outline.saved_id(e.id) === note_id) && location.pathname !== note_path(outline.root_id)) {
			void goto(`${note_path(outline.root_id)}?thread=outline`, { shallow: true, replace: true });
		}
	});

	function show_selected(): void {
		document.getElementById(`entry${outline.selection.head}`)?.scrollIntoView({ block: "nearest" });
	}

	afterNavigate(async (navigation) => {
		const returning = is_return(navigation);
		// The rows are there once what's folded was taken in
		await tick();
		if (document.activeElement === document.body) {
			tree?.focus({ preventScroll: true });
		}
		if (!returning) {
			show_selected();
		}
	});

	/** Go to a page once the server has everything, unless it refuses something, or doesn't answer, or this page was left meanwhile */
	async function follow(url: string | URL): Promise<void> {
		const saved = await outline.queue.settled();
		if (saved && tree !== null) {
			await goto(url);
		}
	}

	beforeNavigate((navigation) => {
		if (navigation.shallow) {
			return;
		}
		if (navigation.willUnload) {
			// What's being typed is a draft, but a move would be lost
			if (!outline.queue.empty) {
				navigation.cancel();
			}
			return;
		}
		outline.leave();
		if (outline.queue.trouble !== null) {
			if (!confirm("The last changes to the outline may not be saved. Leave it?")) {
				navigation.cancel();
			}
		} else if (!outline.queue.empty && navigation.type === "link") {
			// The page which the link leads to may show what was changed
			navigation.cancel();
			void follow(navigation.to!.url);
		}
	});

	/** @returns the box in which an entry is being edited */
	function box(): HTMLTextAreaElement | null {
		return outline.editing === null ? null : tree?.querySelector("textarea") ?? null;
	}

	function run(command: OutlineCommand): void {
		if (command === "open") {
			const id = outline.saved_id(outline.selection.head);
			if (id !== null) {
				// If there's trouble, leaving asks first
				void (outline.queue.trouble === null ? follow(note_path(id)) : goto(note_path(id)));
			}
			return;
		}
		if (command === "escape" && outline.editing === null && !outline.several) {
			inside = false;
			tree?.blur();
			return;
		}
		outline.run(command, box()?.selectionStart ?? null);
		done();
	}

	function mark(state: TodoState | null): void {
		outline.choose_todo(state, box()?.selectionStart ?? null);
		done();
	}

	/** Show what a command did, with the focus in the outline */
	function done(): void {
		// An iPhone shows its keyboard only if the box is focused before the tap has been handled
		flushSync();
		if (outline.editing === null) {
			tree?.focus({ preventScroll: true });
		}
		show_selected();
	}

	/** Take the key which follows `t`; returns whether that was all it was for */
	function choose(event: KeyboardEvent): boolean {
		if (["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock"].includes(event.key)) {
			return true;
		}
		if (event.ctrlKey || event.altKey || event.metaKey || event.key === "Tab") {
			outline.choosing_todo = false;
			return false;
		}
		const choice = STATES.find((s) => s.key === event.key.toLowerCase());
		if (choice !== undefined) {
			mark(choice.state);
		}
		outline.choosing_todo = false;
		event.preventDefault();
		spent = event.key;
		return true;
	}

	/** Keep a press on a button from taking the focus from the text or the outline */
	function keep_focus(event: MouseEvent): void {
		event.preventDefault();
	}

	/** Edit the entry above or below, if the key can't move the caret any further */
	function leave_by_arrow(event: KeyboardEvent, textarea: HTMLTextAreaElement): void {
		const { selectionStart, selectionEnd } = textarea;
		const { editing } = outline;
		if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || selectionStart !== selectionEnd) {
			return;
		}
		setTimeout(() => {
			if (outline.editing === editing && textarea.selectionStart === selectionStart && textarea.selectionEnd === selectionEnd) {
				outline.edit_beside(event.key === "ArrowDown" ? 1 : -1);
				done();
			}
		});
	}

	function onkeydown(event: KeyboardEvent): void {
		const target = event.target as Element;
		const textarea = target instanceof HTMLTextAreaElement ? target : null;
		// A link in an entry has its own keys, and so has the list which "[[" opens. A row has the focus after some of its text was selected.
		if (event.defaultPrevented || is_composing(event) || (textarea === null && target !== tree && !target.matches("[role=treeitem]"))) {
			return;
		}
		if (event.key === "Tab" && outline.editing?.draft === "stale") {
			// It goes to REPLACE and DISCARD
			return;
		}
		if (event.repeat && event.key === spent) {
			event.preventDefault();
			return;
		}
		spent = null;
		if (textarea === null) {
			pointing = false;
		}
		if (textarea === null && outline.choosing_todo && choose(event)) {
			return;
		}
		if (textarea !== null && ["ArrowUp", "ArrowDown"].includes(event.key) && !event.altKey) {
			leave_by_arrow(event, textarea);
			return;
		}
		if (textarea !== null && event.key === "Backspace" && outline.is_blank_new && !event.repeat) {
			event.preventDefault();
			spent = event.key;
			outline.erase_new();
			done();
			return;
		}
		const command = command_of(event, textarea !== null, mod_key === "⌘");
		if (command === null || (command === "undo" && !outline.undoes) || (command === "redo" && !outline.redoes)) {
			return;
		}
		event.preventDefault();
		if (event.repeat && !repeats(command)) {
			return;
		}
		const { editing } = outline;
		run(command);
		if (outline.editing !== editing || outline.choosing_todo) {
			spent = event.key;
		}
	}

	/** Save the entry being edited if the focus went elsewhere in the page, but not to another window */
	function onfocusout(): void {
		setTimeout(() => {
			if (document.hasFocus() && tree !== null && !tree.contains(document.activeElement)) {
				inside = false;
				outline.blurred();
			}
		});
	}

	function clicked(): void {
		pointing = true;
		if (outline.editing === null) {
			tree?.focus({ preventScroll: true });
		}
	}
</script>

<svelte:head>
	<title>{focused ? excerpt(focused.body, 60) : "Deleted note"} · pkm</title>
</svelte:head>

{#snippet choices()}
	{#each STATES as { name, state, text } (name)}
		<button type="button" class="label-button" tabindex="-1" onmousedown={keep_focus} onclick={() => mark(state)}><kbd>{name}</kbd> {text}</button>
	{/each}
{/snippet}

{#snippet buttons()}
	<div class="buttons">
		{#if outline.choosing_todo}
			{@render choices()}
		{:else}
			{#each BUTTONS as { command, text, label, ink } (command)}
				<button type="button" class={["label-button", ink]} tabindex="-1" aria-label={label} onmousedown={keep_focus} onclick={() => run(command)}>{text}</button>
			{/each}
		{/if}
	</div>
{/snippet}

<!-- `n` focuses it, as it does a page's main text box -->
<div
	bind:this={tree}
	class={["outline", { restored }]}
	role="tree"
	aria-label="Outline"
	aria-multiselectable="true"
	aria-activedescendant="entry{outline.selection.head}"
	tabindex="0"
	data-main-composer
	{onkeydown}
	{onfocusout}
	onfocusin={() => (inside = true)}
>
	{#each outline.rows as row (row.id)}
		<OutlineEntry {row} {outline} buttons={pointing && row.id === outline.selection.head ? buttons : undefined} onclicked={clicked} />
	{/each}
</div>

<div class={["line", { shown: line !== null || choosing_by_key }]} role="status">
	{#if choosing_by_key}
		<div class="inner choices">
			{@render choices()}
		</div>
	{:else if line !== null}
		<div class="inner">
			<span>{line}</span>
			{#if outline.queue.trouble !== null}
				<button type="button" class="label-button" onmousedown={keep_focus} onclick={() => outline.retry()}>Try again</button>
			{:else if outline.message?.undo}
				<button type="button" class="label-button" onmousedown={keep_focus} onclick={() => run("undo")}>Undo</button>
			{/if}
		</div>
	{/if}
</div>

<style>
	.outline {
		padding: 12px 0;
		outline: none;
	}

	/* What's folded is known only in the browser, and shouldn't flash by */
	.outline:not(.restored) {
		visibility: hidden;
	}

	.line {
		position: fixed;
		z-index: 10;
		left: 0;
		right: 0;
		bottom: 0;
		padding-bottom: env(safe-area-inset-bottom);
	}

	.shown {
		background-color: var(--card);
		border-top: 1px solid var(--rule-strong);
	}

	.inner {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 16px;
		max-width: calc(var(--column) + 2 * var(--gutter));
		margin: 0 auto;
		padding: 8px var(--gutter);
		font-size: 14px;
	}

	.choices {
		justify-content: flex-start;
	}

	.buttons {
		display: flex;
		flex-wrap: wrap;
		gap: 0 16px;
		margin-top: 2px;
	}

	/* No keys on a phone */
	@media (hover: none) {
		kbd {
			display: none;
		}
	}

	kbd {
		text-transform: none;
		letter-spacing: 0;
		color: var(--text-muted);
		-webkit-text-fill-color: var(--text-muted);
	}
</style>
