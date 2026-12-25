// Which key does what in an outline: org-mode's keys, as far as browsers
// allow them. See docs/outline.md.

/** What the keys, and the buttons under the selected entry, do in an outline */
export type OutlineCommand =
	| "next" | "previous" | "next_sibling" | "previous_sibling" | "parent" | "extend_down" | "extend_up"
	| "fold" | "fold_all"
	| "edit" | "open" | "escape"
	| "add_here" | "add_here_todo" | "add_after" | "add_after_todo"
	| "promote" | "demote" | "promote_subtree" | "demote_subtree" | "move_up" | "move_down"
	| "todo" | "next_todo" | "previous_todo"
	| "remove" | "undo" | "redo";

/** The fields of a KeyboardEvent which say which key it is */
export type KeyPress = Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">;

/** Keys with neither Alt nor Ctrl, "S-" with Shift, which work only while an entry is selected and not edited */
const SELECTED: Record<string, OutlineCommand> = {
	ArrowDown:      "next",
	n:              "next",
	j:              "next",
	ArrowUp:        "previous",
	p:              "previous",
	k:              "previous",
	f:              "next_sibling",
	b:              "previous_sibling",
	u:              "parent",
	"S-ArrowDown":  "extend_down",
	"S-ArrowUp":    "extend_up",
	c:              "fold",
	"S-c":          "fold_all",
	Enter:          "edit",
	e:              "edit",
	o:              "open",
	i:              "add_after",
	l:              "promote",
	r:              "demote",
	"S-l":          "promote_subtree",
	"S-r":          "demote_subtree",
	"S-u":          "move_up",
	"S-d":          "move_down",
	t:              "todo",
	"S-ArrowRight": "next_todo",
	"S-ArrowLeft":  "previous_todo",
	Delete:         "remove",
	Backspace:      "remove",
};

/** Keys which work while an entry is edited too: "A-" is Alt, "C-" is Ctrl, or ⌘ on a Mac, and "S-" is Shift */
const ALWAYS: Record<string, OutlineCommand> = {
	Tab:              "fold",
	"S-Tab":          "fold_all",
	Escape:           "escape",
	"A-Enter":        "add_here",
	"A-S-Enter":      "add_here_todo",
	"C-Enter":        "add_after",
	"C-S-Enter":      "add_after_todo",
	"A-ArrowLeft":    "promote",
	"A-ArrowRight":   "demote",
	"A-S-ArrowLeft":  "promote_subtree",
	"A-S-ArrowRight": "demote_subtree",
	"A-ArrowUp":      "move_up",
	"A-ArrowDown":    "move_down",
	"C-/":            "undo",
	// Where "/" itself takes Shift
	"C-S-/":          "undo",
	"C-z":            "undo",
	"C-S-z":          "redo",
};

/** The commands which a key goes on doing while it's held down */
const REPEATED: ReadonlySet<OutlineCommand> = new Set([
	"next", "previous", "next_sibling", "previous_sibling", "parent", "extend_down", "extend_up",
	"promote", "demote", "promote_subtree", "demote_subtree", "move_up", "move_down", "undo", "redo",
] satisfies OutlineCommand[]);

/**
 * @param editing whether an entry is being edited, rather than selected
 * @param mac     whether ⌘ stands for Ctrl, and Alt with an arrow moves a text's caret
 * @returns what the key does, or null if the outline has no use for it
 */
export function command_of(press: KeyPress, editing: boolean, mac: boolean): OutlineCommand | null {
	const ctrl  = mac ? press.metaKey : press.ctrlKey;
	const other = mac ? press.ctrlKey : press.metaKey;
	// Both are down for AltGr, which types a character
	if (other || (ctrl && press.altKey) || (mac && editing && press.altKey && press.key.startsWith("Arrow"))) {
		return null;
	}
	// With Shift, or Caps Lock, a letter's key is the capital
	const key  = press.key.length === 1 ? press.key.toLowerCase() : press.key;
	const name = `${ctrl ? "C-" : ""}${press.altKey ? "A-" : ""}${press.shiftKey ? "S-" : ""}${key}`;
	return ALWAYS[name] ?? (editing ? null : SELECTED[name]) ?? null;
}

/** @returns whether a key held down does the command again and again */
export function repeats(command: OutlineCommand): boolean {
	return REPEATED.has(command);
}
