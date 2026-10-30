<!-- Model-output: Claude Opus 5.5 -->
<script lang="ts">
	import { afterNavigate, goto } from "$app/navigation";
	import { page } from "$app/state";
	import type { LayoutProps } from "./$types";
	import "./layout.css";

	let { data, children }: LayoutProps = $props();

	let search = $state<HTMLInputElement>();
	let q = $state("");
	let timer: ReturnType<typeof setTimeout> | undefined;

	// The box shows the search being shown, unless it's being typed into
	afterNavigate(() => {
		if (document.activeElement !== search) {
			q = page.url.pathname === "/" ? page.url.searchParams.get("q") ?? "" : "";
		}
	});

	async function search_now(): Promise<void> {
		clearTimeout(timer);
		const text = q.trim();
		const on_results = page.url.pathname === "/" && page.url.searchParams.has("q");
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

	function search_keydown(event: KeyboardEvent): void {
		if (event.key === "Escape") {
			event.preventDefault();
			q = "";
			search?.blur();
			run_search();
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
		if ((event.ctrlKey || event.metaKey) && event.key === "k") {
			event.preventDefault();
			search?.focus();
			search?.select();
			return;
		}
		if (is_typing(event.target) || event.ctrlKey || event.metaKey || event.altKey) {
			return;
		}
		if (event.key === "/") {
			event.preventDefault();
			search?.focus();
			search?.select();
		} else if (event.key === "n") {
			const composer = document.querySelector<HTMLTextAreaElement>("[data-main-composer]");
			if (composer) {
				event.preventDefault();
				composer.focus();
				composer.scrollIntoView({ block: "center" });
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
				<button type="submit" class="label-button">Log out</button>
			</form>
		</div>
	</header>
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
		border-bottom: 1px solid var(--rule);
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
