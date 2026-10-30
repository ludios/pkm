<!-- Model-output: Claude Opus 5.5 -->
<script lang="ts">
	import type { PageProps } from "./$types";

	let { form }: PageProps = $props();
</script>

<svelte:head>
	<title>Log in · pkm</title>
</svelte:head>

<main>
	<h1 class="label">pkm</h1>
	<form method="POST">
		<label>
			<span class="label">Username</span>
			<input type="text" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required value={form?.username ?? ""} />
		</label>
		<label>
			<span class="label">Password</span>
			<input type="password" name="password" autocomplete="current-password" required />
		</label>
		{#if form?.error}
			<p class="error">{form.error}</p>
		{/if}
		<button type="submit">Log in</button>
	</form>
</main>

<style>
	main {
		max-width: 20rem;
		margin: 18vh auto 0;
		padding: 0 16px;
	}

	h1 {
		color: var(--accent);
		margin: 0 0 24px;
	}

	form {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}

	label {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	label .label {
		color: var(--text-muted);
	}

	button {
		align-self: flex-start;
	}

	.error {
		margin: 0;
	}
</style>
