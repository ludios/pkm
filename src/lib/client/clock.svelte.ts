// Model-output: Claude Opus 5.5

// The time which relative times count from, ticking each minute in the
// browser. During SSR and hydration, `now` is null, so that the server's and
// the browser's renders agree whatever their clocks and time zones.

import { A } from "ayy";

class Clock {
	now = $state<number | null>(null);
	#timer: ReturnType<typeof setInterval> | null = null;

	/**
	 * Start ticking; call from the root layout's $effect
	 * @returns a function which stops it
	 */
	start(): () => void {
		A.eq(this.#timer, null);
		this.now = Date.now();
		this.#timer = setInterval(() => {
			this.now = Date.now();
		}, 60_000);
		return () => {
			clearInterval(this.#timer ?? undefined);
			this.#timer = null;
		};
	}
}

export const clock = new Clock();

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * @param iso a note's birth_time
 * @param now milliseconds since the epoch, or null before the page is hydrated
 * @returns e.g. "now", "5m", "3h", "Oct 12", "Oct 12, 2019"; before
 *          hydration, the UTC date "2019-10-12"
 */
export function relative_time(iso: string, now: number | null): string {
	if (now === null) {
		return iso.slice(0, 10);
	}
	const then = new Date(iso);
	const minutes = Math.floor((now - then.getTime()) / 60_000);
	if (minutes < 1) {
		return "now";
	}
	if (minutes < 60) {
		return `${minutes}m`;
	}
	if (minutes < 24 * 60) {
		return `${Math.floor(minutes / 60)}h`;
	}
	const day = `${MONTHS[then.getMonth()]} ${then.getDate()}`;
	return then.getFullYear() === new Date(now).getFullYear() ? day : `${day}, ${then.getFullYear()}`;
}

function pad(n: number): string {
	return String(n).padStart(2, "0");
}

/** @returns e.g. "2019-10-12 14:05", local time; before hydration, UTC with "UTC" */
export function full_time(iso: string, now: number | null): string {
	if (now === null) {
		return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
	}
	const t = new Date(iso);
	return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())} ${pad(t.getHours())}:${pad(t.getMinutes())}`;
}
