// Model-output: Claude Opus 5.5

// The notes which a page shows, and the notes they refer to, as the page
// loads more of them and the owner writes, edits, moves, and deletes.

import { A } from "ayy";
import type { Cursor, Note, NotesPage, Related } from "../note.ts";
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

export class NoteStore {
	/** The notes listed, in the order shown */
	notes   = $state<Note[]>([]);
	related = $state<Related>({ notes: {}, tweet_notes: {} });
	next    = $state<Cursor | null>(null);
	loading = $state(false);
	/** Why loading more failed, or null */
	load_error = $state<string | null>(null);
	/** The note written last on this page, which may not be listed, or null */
	last_added = $state<Note | null>(null);

	readonly options: StoreOptions;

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

	merge(related: Related): void {
		Object.assign(this.related.notes, related.notes);
		Object.assign(this.related.tweet_notes, related.tweet_notes);
	}

	/** Load the page after the last note listed */
	async load_more(): Promise<void> {
		if (this.next === null || this.loading) {
			return;
		}
		this.loading = true;
		this.load_error = null;
		try {
			const params = new URLSearchParams({ before: `${this.next.birth_time}~${this.next.id}` });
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
		} finally {
			this.loading = false;
		}
	}

	/**
	 * Take in a note which was just written: count it as its parent's reply,
	 * and list it, first if newest first, else last, if it belongs in the list.
	 */
	add(note: Note, related: Related): void {
		A(!this.notes.some((n) => n.id === note.id), `note ${note.id} is already listed`);
		this.last_added = note;
		// Counted on the copy the page had; `related` may bring a fresh copy, already counting it
		const parent = note.parent_id === null ? undefined : this.find(note.parent_id);
		if (parent !== undefined) {
			parent.reply_count++;
		}
		this.merge(related);
		if (!this.options.accepts(note, this)) {
			this.related.notes[note.id] = note;
		} else if (this.options.order === "newest") {
			this.notes.unshift(note);
		} else {
			this.notes.push(note);
		}
	}

	/** Show a note's new revision, or where it moved, wherever it's shown */
	update(note: Note, related: Related): void {
		// Counted on the copies the page had; `related` may bring fresh ones, already counting the move
		const old = this.find(note.id);
		if (old !== undefined && old.parent_id !== note.parent_id) {
			for (const [parent_id, change] of [[old.parent_id, -1], [note.parent_id, 1]] as const) {
				const parent = parent_id === null ? undefined : this.find(parent_id);
				if (parent !== undefined) {
					parent.reply_count += change;
				}
			}
		}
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
	 * @param moved how many replies the server moved up
	 */
	remove(id: number, moved: number): void {
		const note = this.find(id);
		const parent = note?.parent_id === null || note === undefined ? undefined : this.find(note.parent_id);
		if (parent !== undefined) {
			parent.reply_count += moved - 1;
		}
		this.notes = this.notes.filter((n) => n.id !== id);
		delete this.related.notes[id];
		for (const n of [...this.notes, ...Object.values(this.related.notes)]) {
			if (n.parent_id === id) {
				n.parent_id = note?.parent_id ?? null;
			}
		}
	}
}
