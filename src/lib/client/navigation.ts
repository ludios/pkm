import type { AfterNavigate } from "$app/navigation";

/** @returns whether the browser loaded the page by a reload, or Back or Forward */
function loaded_again(): boolean {
	const entry = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
	return entry !== undefined && entry.type !== "navigate";
}

/** @returns whether a navigation was Back, Forward, or a reload, which return to where the page was scrolled to */
export function is_return(navigation: AfterNavigate): boolean {
	return navigation.type === "popstate" || (navigation.type === "enter" && loaded_again());
}
