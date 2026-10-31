<!-- Model-output: Claude Opus 5.5 -->
<script lang="ts">
	import { A } from "ayy";
	import { mod_key } from "#lib/client/keys.ts";

	/** Where some keys work, and each one's names, any of which does what it says */
	interface Group {
		where: string;
		keys: [names: string[], does: string][];
	}

	const groups: Group[] = [
		{ where: "On the page", keys: [
			[["/", `${mod_key}+K`], "search"],
			[["n"],                 "write a note"],
			[["j", "k"],            "select the next or previous note"],
			[["o", "Enter"],        "open the selected note"],
			[["r"],                 "reply to it"],
			[["q"],                 "quote it"],
			[["e"],                 "edit it"],
			[["?"],                 "show or hide these keys"],
		] },
		{ where: "In the search box", keys: [
			[["↓"],      "go down to the notes"],
			[["Escape"], "clear the search"],
		] },
		{ where: "Writing", keys: [
			[[`${mod_key}+Enter`], "post, or save an edit"],
			[["Escape"],           "leave the box, or cancel a reply or an edit"],
			[["[["],               "refer to a note, chosen with ↑ ↓ and Enter"],
		] },
	];

	let dialog = $state<HTMLDialogElement>();

	/** Show the keys, or hide them if they're shown */
	export function toggle(): void {
		A(dialog, "the list of keys isn't mounted");
		if (dialog.open) {
			dialog.close();
		} else {
			dialog.showModal();
		}
	}

	/** Hide the keys on a click outside them, which the dialog itself gets, as the table fills it */
	function onclick(event: MouseEvent & { currentTarget: HTMLDialogElement }): void {
		if (event.target === event.currentTarget) {
			event.currentTarget.close();
		}
	}
</script>

<dialog bind:this={dialog} aria-label="Keys" {onclick}>
	<table>
		{#each groups as { where, keys }}
			<tbody>
				<tr>
					<th colspan="2" class="label">{where}</th>
				</tr>
				{#each keys as [names, does]}
					<tr>
						<td>
							{#each names as name, i}
								{#if i > 0}, {/if}<kbd>{name}</kbd>
							{/each}
						</td>
						<td>{does}</td>
					</tr>
				{/each}
			</tbody>
		{/each}
	</table>
</dialog>

<style>
	dialog {
		width: min(32rem, calc(100vw - 2 * var(--gutter)));
		max-height: calc(100dvh - 2 * var(--gutter));
		padding: 0;
		color: var(--text);
		background-color: var(--card);
		border: 1px solid var(--rule-strong);
		/* It has the focus only so that the page doesn't */
		outline: none;
	}

	dialog::backdrop {
		background-color: color-mix(in srgb, var(--card) 70%, transparent);
	}

	table {
		width: 100%;
		padding: 8px 24px 24px;
		border-spacing: 0;
	}

	th {
		padding: 20px 0 6px;
		text-align: left;
		color: var(--accent);
		border-bottom: 1px solid var(--rule);
	}

	td {
		padding: 2px 0;
		vertical-align: baseline;
	}

	tr:nth-child(2) td {
		padding-top: 8px;
	}

	td:first-child {
		padding-right: 24px;
		white-space: nowrap;
	}

	kbd {
		display: inline-block;
		margin: 1px 0;
		padding: 0 6px;
		border: 1px solid var(--rule-strong);
		border-bottom-width: 2px;
		border-radius: 3px;
		background-color: var(--tint);
	}

	/* After the comma before it */
	kbd:not(:first-child) {
		margin-left: 4px;
	}
</style>
