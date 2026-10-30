<!-- Model-output: Claude Opus 5.5 -->
<script lang="ts">
	import { clock, full_time, relative_time } from "#lib/client/clock.svelte.ts";

	interface Props {
		/** A note's birth_time */
		iso: string;
		/** Show the date and time in full, rather than relative to now */
		full?: boolean;
	}

	let { iso, full = false }: Props = $props();

	$effect(() => {
		clock.start();
	});
</script>

<time datetime={iso}>{full ? full_time(iso, clock.now) : relative_time(iso, clock.now)}</time>
