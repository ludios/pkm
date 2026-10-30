// Model-output: Claude Opus 5.5

// The notes which a page shows, and the notes they refer to, as the page
// loads more of them and the owner writes, edits, moves, and deletes.

import { A } from "ayy";
import { MAX_PAGE, type Cursor, type Note, type NotesPage, type NoteTime, type Related } from "../note.ts";
import { note_url } from "../refs.ts";
import type { RenderContext } from "../render.ts";
import type { SearchQuery } from "../search_query.ts";
import { api } from "./api.ts";

export interface StoreOptions {
	/** Origins whose /n/<id> URLs are notes */
	origins:     string[];
	/** The origin to make notes' URLs with */
	link_origin: string;
	/** A timeline or search lists the newest first; a thread, the oldest */
	order:       "newest" | "oldest";
	/** The search whose results are listed, for loading more and highlighting; null for none */
	query:       SearchQuery | null;
	/** The query as typed, sent back to the server for more results */
	query_text:  string;
	/** Whether a note just written belongs in the list, e.g. matches its search */
	accepts:     (note: Note, store: NoteStore) => boolean;
}

/** @returns whether `a` is at `b`'s place in a list of the newest first, or further down */
export function at_or_after(a: NoteTime, b: NoteTime): boolean {
	return a.birth_time < b.birth_time || (a.birth_time === b.birth_time && a.id <= b.id);
}

export class NoteStore {
	/** The notes listed, in the order shown */
	notes   = $state<Note[]>([]);
	related = $state<Related>({ notes: {}, tweet_notes: {} });
	next    = $state<Cursor | null>(null);
	/** Why loading more failed, or null */
	load_error = $state<string | null>(null);
	/** The note written last on this page, which may not be listed, or null */
	last_added = $state<Note | null>(null);

	readonly options: StoreOptions;
	/** The page being loaded, until it's in */
	#loading: Promise<void> | null = null;

	constructor(page: NotesPage, options: StoreOptions) {
		this.options = options;
		this.notes   = page.notes;
		this.related = page.related;
		this.next    = page.next;
	}

	get render_ctx(): RenderContext {
		return { origins: this.options.origins, tweet_notes: this.related.tweet_notes };
	}

	/** @returns the note, whether listed or only referred to */
	find(id: number): Note | undefined {
		return this.notes.find((n) => n.id === id) ?? this.related.notes[id];
	}

	/** @returns the URL which another note uses to refer to the note */
	url_of(id: number): string {
		return note_url(this.options.link_origin, id);
	}

	/**
	 * Take in the server's copies of notes, which count replies afresh. A
	 * listed note takes its copy only at the revision listed: an older one
	 * was overtaken by an answer which came first, and a newer one, edited
	 * elsewhere, may embed notes which weren't sent. Either waits for the
	 * page to load again, as an edit made here comes through update().
	 */
	merge(related: Related): void {
		Object.assign(this.related.notes, related.notes);
		Object.assign(this.related.tweet_notes, related.tweet_notes);
		for (const [i, note] of this.notes.entries()) {
			const copy = related.notes[note.id];
			if (copy?.revision === note.revision) {
				this.notes[i] = copy;
			}
		}
	}

	/**
	 * Load a page and list its notes after those listed
	 * @param from the cursor which the page starts after
	 * @param limit how many notes it may have; the server's default if undefined
	 */
	async #load_page(from: Cursor, limit: number | undefined): Promise<void> {
		this.load_error = null;
		try {
			const params = new URLSearchParams({ before: `${from.birth_time}~${from.id}` });
			if (limit !== undefined) {
				params.set("limit", String(limit));
			}
			if (this.options.query_text !== "") {
				params.set("q", this.options.query_text);
			}
			const page = await api<NotesPage>("GET", `/api/notes?${params}`);
			const listed = new Set(this.notes.map((n) => n.id));
			this.notes.push(...page.notes.filter((n) => !listed.has(n.id)));
			this.merge(page.related);
			this.next = page.next;
		} catch (error) {
			this.load_error = String(error);
		}
	}

	/**
	 * Load the page after the last note listed, unless one is being loaded already
	 * @param limit how many notes the page may have; the server's default if undefined
	 * @returns once it's loaded, or loading it failed, as load_error then says
	 */
	load_more(limit?: number): Promise<void> {
		if (this.next === null) {
			return Promise.resolve();
		}
		this.#loading ??= this.#load_page(this.next, limit).finally(() => {
			this.#loading = null;
		});
		return this.#loading;
	}

	/**
	 * Load pages until the list reaches `place`, as when coming back to it,
	 * unless loading fails, the list ends, or `keep_going` says to stop
	 * @param place where a note of the list was, which may have been deleted since
	 * @param keep_going asked before each page
	 */
	async load_through(place: NoteTime, keep_going: () => boolean): Promise<void> {
		A.eq(this.options.order, "newest");
		while (this.next !== null && this.load_error === null && !at_or_after(this.next, place) && keep_going()) {
			await this.load_more(MAX_PAGE);
		}
	}

	/**
	 * Take in a note which was just written, and list it, first if newest
	 * first, else last, if it belongs in the list.
	 * @param related as the server sent it, with the note's parent counting it
	 */
	add(note: Note, related: Related): void {
		A(!this.notes.some((n) => n.id === note.id), `note ${note.id} is already listed`);
		this.last_added = note;
		this.merge(related);
		if (!this.options.accepts(note, this)) {
			this.related.notes[note.id] = note;
		} else if (this.options.order === "newest") {
			this.notes.unshift(note);
		} else {
			this.notes.push(note);
		}
	}

	/**
	 * Show a note's new revision, or where it moved, wherever it's shown
	 * @param related as the server sent it, with the note's parents, before and after a move, counting it
	 */
	update(note: Note, related: Related): void {
		this.merge(related);
		const i = this.notes.findIndex((n) => n.id === note.id);
		if (i !== -1) {
			this.notes[i] = note;
		}
		if (note.id in this.related.notes) {
			this.related.notes[note.id] = note;
		}
	}

	/**
	 * Stop showing a deleted note; its replies now reply to its parent.
	 * @param parent_id the note it replied to, as the server found it, or null
	 * @param related   as the server sent it, with the parent counting the replies moved up
	 */
	remove(id: number, parent_id: number | null, related: Related): void {
		this.notes = this.notes.filter((n) => n.id !== id);
		delete this.related.notes[id];
		this.merge(related);
		for (const n of [...this.notes, ...Object.values(this.related.notes)]) {
			if (n.parent_id === id) {
				n.parent_id = parent_id;
			}
		}
	}
}
