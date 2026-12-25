import { describe, expect, it } from "vitest";
import { command_of, type KeyPress } from "./outline_keys.ts";

/** @returns the key named like "C-S-z", with C for Ctrl, A for Alt, M for ⌘, and S for Shift */
function press(name: string): KeyPress {
	const parts = name.split("-");
	const has = (modifier: string) => parts.slice(0, -1).includes(modifier);
	return { key: parts.at(-1)!, ctrlKey: has("C"), altKey: has("A"), metaKey: has("M"), shiftKey: has("S") };
}

/** @returns what the key does to a selected entry */
function selected(name: string): string | null {
	return command_of(press(name), false, false);
}

/** @returns what the key does while an entry is edited */
function edited(name: string): string | null {
	return command_of(press(name), true, false);
}

describe("command_of", () => {
	it("has org-mode's keys for a selected entry", () => {
		expect(["n", "ArrowDown", "S-ArrowDown", "Tab", "S-Tab", "S-C", "Enter", "S-U"].map(selected)).toEqual(["next", "next", "extend_down", "fold", "fold_all", "fold_all", "edit", "move_up"]);
		expect(["A-ArrowLeft", "A-S-ArrowLeft", "A-Enter", "A-S-Enter", "C-Enter", "C-S-Enter", "C-z", "C-S-Z", "C-/"].map(selected))
			.toEqual(["promote", "promote_subtree", "add_here", "add_here_todo", "add_after", "add_after_todo", "undo", "redo", "undo"]);
		expect(["x", "S-Enter", "C-c", "C-n", "A-n", "M-z", "ArrowLeft", " ", "/", "?"].map(selected)).toEqual(Array(10).fill(null));
	});

	it("leaves the letters and the plain arrows to the text while an entry is edited", () => {
		expect(["n", "ArrowDown", "S-ArrowDown", "Enter", "Delete", "Backspace", "t", "C-c"].map(edited)).toEqual(Array(8).fill(null));
		expect(["Tab", "Escape", "A-ArrowDown", "C-Enter", "C-z"].map(edited)).toEqual(["fold", "escape", "move_down", "add_after", "undo"]);
	});

	it("takes a letter for the same key under Caps Lock", () => {
		expect(command_of(press("L"), false, false)).toBe("promote");
		expect(command_of(press("S-l"), false, false)).toBe("promote_subtree");
	});

	it("leaves AltGr alone, which is Ctrl and Alt at once", () => {
		expect(command_of(press("C-A-Enter"), false, false)).toBeNull();
	});

	it("has ⌘ for Ctrl on a Mac, where Alt+arrows move the caret of a text", () => {
		expect(command_of(press("M-Enter"), true, true)).toBe("add_after");
		expect(command_of(press("C-Enter"), true, true)).toBeNull();
		expect(command_of(press("A-ArrowLeft"), true, true)).toBeNull();
		expect(command_of(press("A-ArrowLeft"), false, true)).toBe("promote");
		expect(command_of(press("A-Enter"), true, true)).toBe("add_here");
	});
});
