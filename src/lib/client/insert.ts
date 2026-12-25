// Where QUOTE puts a note's URL: the text box focused last, or the page's
// main one.

/** Something which takes in text at its caret, or in a place of its own */
export interface Insertable {
	insert(text: string): void;
}

/** What was focused last, while it's on the page */
let last_focused: Insertable | null = null;
/** Where text goes when nothing on the page was focused */
let main: Insertable | null = null;

/** Put `text` on a line of its own where the owner wrote last, or in the page's main box */
export function insert_text(text: string): void {
	(last_focused ?? main)?.insert(text);
}

export function set_last_focused(target: Insertable): void {
	last_focused = target;
}

export function set_main(target: Insertable): void {
	main = target;
}

/** Stop putting text into `target`, as when it leaves the page */
export function forget(target: Insertable): void {
	if (last_focused === target) {
		last_focused = null;
	}
	if (main === target) {
		main = null;
	}
}
