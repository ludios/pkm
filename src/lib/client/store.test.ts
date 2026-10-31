// Model-output: Claude Opus 5.5

import { describe, expect, it } from "vitest";
import type { Note, Related } from "../note.ts";
import { NoteStore } from "./store.svelte.ts";

/** @returns a note with `fields`, the rest made up */
function note(id: number, fields: Partial<Note> = {}): Note {
	return { id, birth_time: `2026-10-30T00:00:0${id}.000000+00:00`, parent_id: null, revision: 1, format: "markdown", body: `note ${id}`, agent: null, reply_count: 0, orig: null, ...fields };
}

/** @returns `notes`, as the server sends them with an answer */
function related(...notes: Note[]): Related {
	return { notes: Object.fromEntries(notes.map((n) => [n.id, n])), tweet_notes: {} };
}

/** @returns a timeline which lists `notes` and takes in every note written */
function timeline(...notes: Note[]): NoteStore {
	return new NoteStore({ notes, related: related(), next: null }, {
		origins:     [],
		link_origin: "https://pkm.example",
		order:       "newest",
		query:       null,
		query_text:  "",
		accepts:     () => true,
	});
}

/** @returns each note listed as [id, parent_id, reply_count] */
function listed(store: NoteStore): [number, number | null, number][] {
	return store.notes.map((n) => [n.id, n.parent_id, n.reply_count]);
}

describe("NoteStore", () => {
	// The server's counts below include replies written elsewhere, which the page doesn't know of

	it("shows the parent of a reply as the server sent it, counting the reply", () => {
		const store = timeline(note(1));
		store.add(note(2, { parent_id: 1 }), related(note(1, { reply_count: 3 })));
		expect(listed(store)).toEqual([[2, 1, 0], [1, null, 3]]);
	});

	it("shows both parents of a moved note as the server sent them", () => {
		const store = timeline(note(3, { parent_id: 1 }), note(2), note(1, { reply_count: 1 }));
		store.update(note(3, { parent_id: 2 }), related(note(2, { reply_count: 4 }), note(1, { reply_count: 2 })));
		expect(listed(store)).toEqual([[3, 2, 0], [2, null, 4], [1, null, 2]]);
	});

	it("keeps a listed note as it is when a copy comes at another revision", () => {
		// Edited here to revision 2, while a slower answer brings revision 1;
		// and edited elsewhere to revision 3, which might embed notes not sent
		const store = timeline(note(2, { parent_id: 1 }), note(1, { revision: 2, body: "edited here" }));
		store.merge(related(note(1, { reply_count: 1 })));
		store.merge(related(note(1, { revision: 3, reply_count: 1 })));
		expect(store.notes[1]).toMatchObject({ revision: 2, body: "edited here", reply_count: 0 });
	});

	it("moves a deleted note's replies up to its parent, which the server counted", () => {
		const store = timeline(note(4, { parent_id: 2 }), note(3, { parent_id: 2 }), note(2, { parent_id: 1, reply_count: 2 }), note(1, { reply_count: 1 }));
		store.remove(2, 1, related(note(1, { reply_count: 5 })));
		expect(listed(store)).toEqual([[4, 1, 0], [3, 1, 0], [1, null, 5]]);
	});

	it("moves a deleted note's replies to the parent which the server found, though the page had another", () => {
		const store = timeline(note(3, { parent_id: 2 }), note(2, { parent_id: 1, reply_count: 1 }), note(1, { reply_count: 1 }));
		// Moved under note 7 elsewhere
		store.remove(2, 7, related(note(7, { reply_count: 1 })));
		expect(listed(store)).toEqual([[3, 7, 0], [1, null, 1]]);
	});
});
