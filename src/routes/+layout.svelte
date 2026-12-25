<script lang="ts">
	import { afterNavigate, goto } from "$app/navigation";
	import { navigating, page } from "$app/state";
	import { clock } from "#lib/client/clock.svelte.ts";
	import { saved_drafts } from "#lib/client/drafts.ts";
	import { is_composing } from "#lib/client/keys.ts";
	import Keys from "#lib/components/Keys.svelte";
	import type { LayoutProps } from "./$types";
	import "./layout.css";

	let { data, children }: LayoutProps = $props();

	// Relative times show dates until hydration, then count from now
	$effect(() => clock.start());
	// Notes show which have drafts once hydrated, as the server can't know
	$effect(() => saved_drafts.watch());

	/** @returns the query of the search which the page shows, or "" */
	function shown_query(): string {
		return page.url.pathname === "/" ? page.url.searchParams.get("q") ?? "" : "";
	}

	let search = $state<HTMLInputElement>();
	let keys = $state<ReturnType<typeof Keys>>();
	let q = $state(shown_query());
	let timer: ReturnType<typeof setTimeout> | undefined;

	// The box shows the search being shown, unless it's being typed into
	afterNavigate(() => {
		if (document.activeElement !== search) {
			q = shown_query();
		}
	});

	/** @returns whether `url` is of a search's results */
	function is_search(url: typeof page.url | undefined): boolean {
		return url?.pathname === "/" && url.searchParams.has("q");
	}

	async function search_now(): Promise<void> {
		clearTimeout(timer);
		const text = q.trim();
		const on_results = is_search(page.url);
		// Emptying the box leaves a page which shows no search as it is, and
		// stays there if a search is on its way to it
		if (text === "" && !on_results) {
			if (is_search(navigating.to?.url)) {
				await goto(page.url.href, { replace: true, reset: false });
			}
			return;
		}
		// The first keystroke of a search adds a history entry, so that Back leaves the
		// search. Focus stays in the box, and the results start at the top.
		await goto(text === "" ? "/" : `/?q=${encodeURIComponent(q)}`, { replace: on_results, reset: false });
		window.scrollTo(0, 0);
	}

	function run_search(): void {
		void search_now();
	}

	function oninput(): void {
		clearTimeout(timer);
		timer = setTimeout(run_search, 150);
	}

	/** @returns whether `target` is a control which Enter itself activates, such as a button or a link */
	function is_control(target: EventTarget | null): boolean {
		return target instanceof HTMLElement && target.closest("a[href], button, summary, [role=button]") !== null;
	}

	/** @returns the notes on the page which j and k move between, which embeds aren't */
	function selectable(): HTMLElement[] {
		return [...document.querySelectorAll<HTMLElement>("article.note")];
	}

	/**
	 * Select the note `step` notes after the selected one, or the first.
	 * @param step 1 for the next note, -1 for the one before
	 */
	function select(step: number): void {
		const notes = selectable();
		const current = notes.findIndex((n) => n.hasAttribute("data-selected"));
		const next = notes[current === -1 ? 0 : Math.min(Math.max(current + step, 0), notes.length - 1)];
		if (next === undefined) {
			return;
		}
		notes[current]?.removeAttribute("data-selected");
		next.setAttribute("data-selected", "");
		next.scrollIntoView({ block: "nearest" });
		// A button or link which kept the focus from a click would take Enter, which is the selection's now
		if (is_control(document.activeElement)) {
			(document.activeElement as HTMLElement).blur();
		}
	}

	/** Press the selected note's button or link marked with data-key=`key` */
	function act(key: string): boolean {
		const target = document.querySelector<HTMLElement>(`article.note[data-selected] > .meta [data-key="${key}"]`);
		target?.click();
		return target !== null;
	}

	function search_keydown(event: KeyboardEvent): void {
		if (is_composing(event)) {
			return;
		}
		if (event.key === "Escape") {
			event.preventDefault();
			q = "";
			search?.blur();
			run_search();
		} else if (event.key === "ArrowDown") {
			event.preventDefault();
			search?.blur();
			select(1);
		} else if (event.key === "Enter") {
			event.preventDefault();
			run_search();
			// On a phone, put the keyboard away to show the results
			if (matchMedia("(hover: none)").matches) {
				search?.blur();
			}
		}
	}

	function is_typing(target: EventTarget | null): boolean {
		return target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
	}

	function onkeydown(event: KeyboardEvent): void {
		// Something on the page has used it, such as an outline
		if (event.defaultPrevented) {
			return;
		}
		// A key for the page, rather than for a text box or for the browser
		const plain = !is_typing(event.target) && !event.ctrlKey && !event.metaKey && !event.altKey;
		if (plain && event.key === "?") {
			event.preventDefault();
			// Held down, it would show and hide the list again and again
			if (!event.repeat) {
				keys?.toggle();
			}
			return;
		}
		// The page is out of reach under a modal dialog, such as the list of keys
		if (document.querySelector("dialog:modal") !== null) {
			return;
		}
		if ((event.ctrlKey || event.metaKey) && event.key === "k") {
			event.preventDefault();
			search?.focus();
			search?.select();
			return;
		}
		if (!plain) {
			return;
		}
		if (event.key === "/") {
			event.preventDefault();
			search?.focus();
			search?.select();
		} else if (event.key === "n") {
			// A text box, or an outline, which can be longer than the window and shows its own selection
			const composer = document.querySelector<HTMLElement>("[data-main-composer]");
			if (composer) {
				event.preventDefault();
				composer.focus({ preventScroll: true });
				(composer.querySelector("[aria-selected=true]") ?? composer).scrollIntoView({ block: "center" });
			}
		} else if (event.key === "j" || event.key === "k") {
			event.preventDefault();
			select(event.key === "j" ? 1 : -1);
		} else if (["o", "r", "q", "e"].includes(event.key) || (event.key === "Enter" && !is_control(event.target))) {
			if (act(event.key === "Enter" ? "o" : event.key)) {
				event.preventDefault();
			}
		}
	}
</script>

<svelte:window {onkeydown} />

{#if data.username !== null}
	<header>
		<div class="inner">
			<a class="home label" href="/">pkm</a>
			<input
				bind:this={search}
				bind:value={q}
				type="search"
				class="search"
				placeholder="Search"
				aria-label="Search"
				autocapitalize="none"
				autocomplete="off"
				spellcheck="false"
				enterkeyhint="search"
				{oninput}
				onkeydown={search_keydown}
			/>
			<form method="POST" action="/logout">
				<button type="submit" class="label-button ink-muted">Log out</button>
			</form>
		</div>
	</header>
	<Keys bind:this={keys} outline={page.url.searchParams.get("thread") === "outline"} />
{/if}

<main>
	{@render children()}
</main>

<style>
	:global(html) {
		--gutter: 16px;
	}

	@media (min-width: 720px) {
		:global(html) {
			--gutter: 24px;
		}
	}

	header {
		position: sticky;
		top: 0;
		z-index: 10;
		background-color: var(--card);
		border-bottom: 2px solid var(--accent);
		padding-top: env(safe-area-inset-top);
	}

	.inner, main {
		max-width: calc(var(--column) + 2 * var(--gutter));
		margin: 0 auto;
		padding-left: max(var(--gutter), env(safe-area-inset-left));
		padding-right: max(var(--gutter), env(safe-area-inset-right));
	}

	.inner {
		display: flex;
		align-items: center;
		gap: 16px;
		height: 56px;
	}

	.home {
		color: var(--accent);
		font-weight: 700;
		text-decoration: none;
	}

	.search {
		flex: 1;
		min-width: 0;
		padding: 6px 10px;
	}

	main {
		padding-bottom: calc(40vh + env(safe-area-inset-bottom));
	}
</style>
