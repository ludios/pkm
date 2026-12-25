// An outline on a page: what's selected, edited, and folded, what the
// commands do to it at once, and what they leave for the queue to send. The
// commands on trees are in ../outline.ts. See docs/outline.md.

import { getLogger } from "@logtape/logtape";
import { A } from "ayy";
import { SvelteMap } from "svelte/reactivity";
import { UNFOLDED, cycle_outline, cycle_subtree, reveal, rows_of, shown_at, type Folds, type OutlineState, type SubtreeState } from "../folding.ts";
import { TODO_STATES, render_entry, todo_state, with_todo_state, type TodoState } from "../heading.ts";
import type { Format, Note } from "../note.ts";
import {
	RefusedError, children_changes, delete_subtrees, end_of, index_of, insert_entry, move_subtrees, parent_of, place_after,
	place_below, reinsert_entry, reversed, shift_levels, sibling_of, tab_levels, type ChildrenChange, type Entries, type NewPlace, type OutlineAnswer, type OutlinePage, type Step,
} from "../outline.ts";
import { draft_keys, join_drafts, load_draft, save_draft, saved_drafts } from "./drafts.ts";
import type { OutlineCommand } from "./outline_keys.ts";
import { StepQueue, type Transport } from "./outline_queue.svelte.ts";
import { NoteStore, type StoreOptions } from "./store.svelte.ts";

const log = getLogger(["pkm", "outline"]);

/** How many steps can be undone */
const MAX_UNDO = 100;
/** How many entries can be deleted without a question */
const MAX_UNASKED = 10;
/** A body which leaves an entry nothing to say: blank, but for a # heading's marks and a TODO state */
const NOTHING = new RegExp(`^\\s*#*\\s*(?:${TODO_STATES.join("|")})?\\s*$`);

export interface OutlineOptions {
	/** Origins whose /n/<id> URLs are notes */
	origins:     string[];
	/** The origin to make notes' URLs with */
	link_origin: string;
	transport:   Transport;
	/** Ask the owner a question; returns whether they said yes */
	confirm(question: string): boolean;
	/** Called once the last entry which wasn't deleted is */
	onemptied(): void;
}

/** The entries selected: siblings, from where the selection began to its other end; one entry if they're the same */
export interface Selection {
	anchor: number;
	head:   number;
}

/** An entry being edited, whose text is the outline's `text` */
export interface Editing {
	id:    number;
	/** Where to put the caret, each time that this is another object */
	caret: number;
	/**
	 * Whether the text is from a draft which was left earlier. A "stale" one
	 * began from another revision than the note has now, and isn't saved
	 * unless the owner says that it should replace that.
	 */
	draft: "none" | "left" | "stale";
}

/** A line which tells the owner what happened */
export interface Message {
	text: string;
	/** Whether to offer UNDO with it */
	undo: boolean;
}

/** An entry whose text was cut in two for a new one */
interface Split {
	id:     number;
	/** Its whole body */
	before: string;
	/** What stayed of it */
	after:  string;
}

/** What the draft of a new entry has besides its text */
interface NewDraft {
	format:  Format;
	split:   Split | null;
	/** How the new entry, as 0, changes the lists of children */
	changes: ChildrenChange[];
}

/** A new entry which hasn't been left yet, so that only this page knows of it */
interface NewEntry extends Omit<NewDraft, "changes"> {
	id:       number;
	/** The outline without it */
	before:   Entries;
	/** What was selected before it was made */
	from:     Selection;
	/** The level it began at */
	level:    number;
	/** How many of the levels it can have Tab has gone through */
	tabs:     number;
	/** The outline before each command on the new entry since it was made or typed in */
	earlier:  Entries[];
}

/** Text typed here which the server may not have yet, saved as a draft */
interface Typed {
	key:  string;
	text: string;
	/** For an entry which the server hasn't made yet, what else its draft has */
	made: NewDraft | null;
}

/** A step which can be undone, or redone */
interface Done {
	step:   Step;
	/** What was selected before it, and after */
	before: Selection;
	after:  Selection;
}

/** @returns the selection of one entry */
function only(id: number): Selection {
	return { anchor: id, head: id };
}

/** @returns `count` entries, in words */
function count_of(count: number): string {
	return count === 1 ? "1 entry" : `${count} entries`;
}

/** @returns a body as a textarea has it, with each line ending as "\n" */
function as_typed(body: string): string {
	return body.replace(/\r\n?/g, "\n");
}

/** @returns a new entry's draft as saved, or null if it isn't one */
function parse_new_draft(saved: string): (NewDraft & { body: string }) | null {
	try {
		return JSON.parse(saved) as NewDraft & { body: string };
	} catch (error) {
		log.warn("ignoring the draft of a new entry, as it isn't JSON: {error}", { error });
		return null;
	}
}

/** @returns the browser's localStorage, or null during SSR or when it's unavailable */
function local_storage(): Storage | null {
	try {
		return typeof localStorage === "undefined" ? null : localStorage;
	} catch {
		return null;
	}
}

export class Outline {
	/** The outline with everything done to it here, whether or not the server has done it yet */
	entries   = $state.raw<Entries>([]);
	folds     = $state.raw<Folds>(UNFOLDED);
	/** The entries which aren't folded away */
	readonly rows = $derived(rows_of(this.entries, this.folds));
	selection = $state.raw<Selection>(only(0));
	editing   = $state.raw<Editing | null>(null);
	/** The text of the entry being edited */
	text      = $state("");
	/** Whether a key or a button is to say which TODO state the selected entries get */
	choosing_todo = $state(false);
	message   = $state.raw<Message | null>(null);
	/** The notes of the entries, by their negative ids until the server made them, and the notes which those refer to */
	store     = $state.raw() as NoteStore;
	readonly queue: StepQueue;

	readonly #options: OutlineOptions;
	/** The notes of entries which were deleted here, for undo */
	#deleted = new Map<number, Note>();
	#next_id = -1;
	#new: NewEntry | null = null;
	/** Text typed here since the page was loaded, by the entry's id */
	#typed = new SvelteMap<number, Typed>();
	#undo: Done[] = [];
	#redo: Done[] = [];
	/** What could be undone and redone next when the text being edited last changed; whatever came later moved the entry */
	#typed_at: { undo: Done | undefined; redo: Done | undefined } = { undo: undefined, redo: undefined };
	/** Whether the entry being edited was only come to by ↑ or ↓, and nothing was typed in it */
	#passing = false;
	/** What the last command made of the folds, if that was Tab or Shift+Tab */
	#cycled: { id: number; state: SubtreeState } | { id: null; state: OutlineState } | null = null;

	/** @param note_id the note which the page is about, to select */
	constructor(page: OutlinePage, note_id: number, options: OutlineOptions) {
		this.#options = options;
		this.queue = new StepQueue(options.transport, {
			ondone:    (step, answer) => this.#take_answer(step, answer),
			onrefused: (why, now) => this.#start_over(why, now),
		});
		this.#take_page(page);
		this.selection = only(note_id);
		this.folds = reveal(this.entries, this.folds, index_of(this.entries, note_id));
	}

	/** @returns the id of the entry's note; the entry's own if the note hasn't been made yet */
	#note_id(id: number): number {
		return this.queue.note_ids.get(id) ?? id;
	}

	/** @returns the entry's note, with the body which the entry has here; undefined if it's deleted */
	note_of(id: number): Note | undefined {
		return this.store.related.notes[this.#note_id(id)];
	}

	/** @returns the id of the entry's note, or null if the server hasn't made it yet */
	saved_id(id: number): number | null {
		const note_id = this.#note_id(id);
		return note_id > 0 ? note_id : null;
	}

	get root_id(): number {
		return this.entries[0]!.id;
	}

	/** The indexes of the topmost and the lowest of the siblings selected */
	get #selected(): [first: number, last: number] {
		const { anchor, head } = this.selection;
		const ends = [index_of(this.entries, anchor), index_of(this.entries, head)];
		return [Math.min(...ends), Math.max(...ends)];
	}

	/** The ids of the entries selected, with what's below them if they're several */
	readonly selected_ids = $derived.by(() => {
		const { anchor, head } = this.selection;
		if (anchor === head) {
			return new Set([head]);
		}
		const [first, last] = this.#selected;
		return new Set(this.entries.slice(first, end_of(this.entries, last)).map((e) => e.id));
	});

	/** Whether several entries are selected */
	get several(): boolean {
		return this.selection.anchor !== this.selection.head;
	}

	#set_body(id: number, body: string): void {
		const { notes } = this.store.related;
		const note_id = this.#note_id(id);
		notes[note_id] = { ...notes[note_id]!, body };
	}

	#set_folds(folds: Folds): void {
		this.folds = folds;
		try {
			const saved = (ids: ReadonlySet<number>): number[] => this.entries.flatMap(({ id }) => ids.has(id) && this.#note_id(id) > 0 ? [this.#note_id(id)] : []);
			local_storage()?.setItem(`pkm-folds:${this.root_id}`, JSON.stringify({ text: saved(folds.text), below: saved(folds.below) }));
		} catch {
			// It's full; the folds last as long as the page, then
		}
	}

	#saved_folds(): Folds {
		try {
			const { text, below } = JSON.parse(local_storage()?.getItem(`pkm-folds:${this.root_id}`) ?? "") as { text: number[]; below: number[] };
			return { text: new Set(text), below: new Set(below) };
		} catch {
			return UNFOLDED;
		}
	}

	/** Show the outline as it is on the server */
	#take_page(page: OutlinePage): void {
		const { origins, link_origin } = this.#options;
		const options: StoreOptions = { origins, link_origin, order: "oldest", query: null, query_text: "", accepts: () => false };
		const notes = Object.fromEntries([...Object.values(page.related.notes), ...page.notes].map((n) => [n.id, n]));
		this.store = new NoteStore({ notes: [], related: { notes, tweet_notes: page.related.tweet_notes }, next: null }, options);
		this.queue.reset(page);
		this.entries = page.entries;
		this.#deleted.clear();
		this.#typed.clear();
		this.#new  = null;
		this.#undo = [];
		this.#redo = [];
	}

	/**
	 * Take in what only this browser knows: what's folded, and the new entry
	 * which was being typed when the page was left; for after hydration
	 */
	restore(): void {
		const { head } = this.selection;
		this.folds = reveal(this.entries, this.#saved_folds(), index_of(this.entries, head));
		this.#restore_new();
	}

	/**
	 * Select the entry of a note, and fold everything else, as when the page
	 * was left, if it's still there, and no new entry was brought back
	 */
	come_back_to(note_id: number): void {
		const at = index_of(this.entries, note_id);
		if (at !== -1 && this.editing === null) {
			this.selection = only(note_id);
			// The page's own note needn't stay visible, as it does when the page is first opened
			this.folds = reveal(this.entries, this.#saved_folds(), at);
		}
	}

	/** Take in what the server answered to a step */
	#take_answer(step: Step, answer: OutlineAnswer): void {
		const { notes, tweet_notes } = this.store.related;
		Object.assign(tweet_notes, answer.related.tweet_notes);
		for (const note of Object.values(answer.related.notes)) {
			// An entry's note has here what was done to it since, too
			if (this.queue.revision_of(note.id) === undefined) {
				notes[note.id] = note;
			}
		}
		const { created_id } = answer;
		if (created_id !== null) {
			const { id, body } = step.made!;
			const note = answer.notes.find((n) => n.id === created_id)!;
			if (id in notes) {
				notes[created_id] = { ...note, body: notes[id]!.body };
				delete notes[id];
			} else {
				this.#deleted.set(created_id, { ...note, body: this.#deleted.get(id)!.body });
				this.#deleted.delete(id);
			}
			this.#drop_draft(id, body);
		}
		for (const { id, after } of step.edits) {
			this.#drop_draft(id, after);
		}
		if (this.#new !== null) {
			// Its draft can name the new note now
			this.#save_new();
		}
		this.#set_folds(this.folds);
		if (step.after.length === 0) {
			this.#options.onemptied();
		}
	}

	#mark_typed(): void {
		this.#typed_at = { undo: this.#undo.at(-1), redo: this.#redo.at(-1) };
	}

	/** Go on from the outline as the server has it, after it refused a step */
	#start_over(why: string, page: OutlinePage): void {
		const { editing } = this;
		const kept = [...this.#typed.values()].some((t) => t.text.trim() !== "");
		const selected = this.#note_id(this.selection.head);
		const edited = editing === null ? 0 : this.#note_id(editing.id);
		this.editing = null;
		this.choosing_todo = false;
		this.#take_page(page);
		this.selection = only(index_of(this.entries, selected) === -1 ? this.root_id : selected);
		this.folds = reveal(this.entries, this.#saved_folds(), index_of(this.entries, this.selection.head));
		this.message = { text: `${why}. It was loaded again${kept ? ", and what you typed was kept as a draft" : ""}.`, undo: false };
		// The outline can still refer to a note which is no longer in it
		if (!this.#restore_new() && editing !== null && this.entries.some((e) => e.id === edited && !e.deleted)) {
			this.#start_editing(edited, editing.caret);
		}
	}

	/** Do what the owner asked for, or say why it can't be done */
	#attempt(action: () => void): void {
		const cycled = this.#cycled;
		this.message = null;
		this.choosing_todo = false;
		try {
			action();
		} catch (error) {
			if (!(error instanceof RefusedError)) {
				throw error;
			}
			this.message = { text: `${error.message}.`, undo: false };
		}
		if (this.#cycled === cycled) {
			this.#cycled = null;
		}
	}

	/** Find out from the server whether it has the last changes, after it didn't answer */
	async retry(): Promise<void> {
		this.message = null;
		await this.queue.retry();
	}

	/** @throws RefusedError if the outline can't be changed while it isn't known whether the server has the last changes */
	#check_trouble(): void {
		if (this.queue.trouble !== null) {
			throw new RefusedError("Nothing can be changed until the server answers again");
		}
	}

	/**
	 * Show other entries. What was visible and is still there stays visible,
	 * and so does what's selected.
	 */
	#show(entries: Entries, selection: Selection): void {
		const wanted = [...this.rows.map((r) => r.id), selection.anchor, selection.head];
		const at = new Map(entries.map((e, i) => [e.id, i]));
		const shown = new Set(rows_of(entries, this.folds).map((r) => r.id));
		let { folds } = this;
		for (const id of wanted) {
			if (at.has(id) && !shown.has(id)) {
				folds = reveal(entries, folds, at.get(id)!);
			}
		}
		this.entries = entries;
		this.selection = selection;
		if (folds !== this.folds) {
			this.#set_folds(folds);
		}
		if (this.editing !== null && !at.has(this.editing.id)) {
			this.editing = null;
		}
	}

	/** Show what a step did, and leave it for the server to do */
	#take_step(step: Step, selection: Selection): void {
		const { notes } = this.store.related;
		const live = new Set(step.after.flatMap((e) => e.deleted ? [] : [this.#note_id(e.id)]));
		for (const { id, deleted } of step.before) {
			const note_id = this.#note_id(id);
			if (!deleted && !live.has(note_id)) {
				this.#deleted.set(note_id, notes[note_id]!);
				delete notes[note_id];
			}
		}
		for (const note_id of live) {
			const note = this.#deleted.get(note_id);
			if (note !== undefined) {
				notes[note_id] = note;
				this.#deleted.delete(note_id);
			}
		}
		for (const { id, after } of step.edits) {
			this.#set_body(id, after);
		}
		this.#show(step.after, selection);
		this.queue.push(step);
	}

	/** Do a step which can be undone */
	#do(step: Step, selection = this.selection): void {
		this.#undo = [...this.#undo, { step, before: this.selection, after: selection }].slice(-MAX_UNDO);
		this.#redo = [];
		this.#take_step(step, selection);
	}

	/** Change the tree; for a new entry which hasn't been left yet, that's a part of making it */
	#change_tree(entries: Entries): void {
		if (this.#new !== null) {
			this.#new.earlier.push(this.entries);
			this.#show(entries, this.selection);
			this.#save_new();
			return;
		}
		this.#do({ before: this.entries, after: entries, edits: [], made: null });
	}

	// Drafts

	/** @returns the key for the draft of an entry's body as it is now */
	#edit_key(id: number): string {
		const note_id = this.#note_id(id);
		return `edit:${note_id}@${this.queue.revision_of(note_id)}`;
	}

	/** @returns whether it's saved */
	#save_typed({ key, text, made }: Typed): boolean {
		return save_draft(key, made === null ? text : text.trim() === "" ? "" : JSON.stringify({ ...made, body: text }));
	}

	/** Drop the draft of what was typed into an entry, if there's one */
	#forget_typed(id: number): void {
		const typed = this.#typed.get(id);
		if (typed !== undefined) {
			save_draft(typed.key, "");
			this.#typed.delete(id);
		}
	}

	/** Have what was typed into an entry's body, as it is now, saved as a draft */
	#keep_typed(id: number, text: string): void {
		const typed = { key: this.#edit_key(id), text, made: null };
		this.#typed.set(id, typed);
		this.#save_typed(typed);
	}

	/** Save the new entry's draft, with where it is now; returns whether it's saved */
	#save_new(): boolean {
		const entry = this.#new!;
		const typed = this.#typed.get(entry.id)!;
		const id_of = (id: number): number => id === entry.id ? 0 : this.#note_id(id);
		const changes = children_changes(entry.before, this.entries).map(({ parent_id, before, after }) => ({
			parent_id: id_of(parent_id),
			before:    before.map(([id, skipped]): [number, number] => [id_of(id), skipped]),
			after:     after.map(([id, skipped]): [number, number] => [id_of(id), skipped]),
		}));
		const split = entry.split === null ? null : { ...entry.split, id: id_of(entry.split.id) };
		typed.made = { format: entry.format, split, changes };
		return this.#save_typed(typed);
	}

	/**
	 * Drop the draft of an entry whose body the server has now
	 * @param body that body; if something else was typed since, the draft goes on from the note's new revision
	 */
	#drop_draft(id: number, body: string): void {
		const typed = this.#typed.get(id);
		if (typed === undefined || (this.editing?.id === id && this.editing.draft === "stale")) {
			return;
		}
		this.#forget_typed(id);
		if (typed.text !== body) {
			this.#keep_typed(id, typed.text);
		}
	}

	/** Save what's in the box as a draft; for after each change to it */
	typed(): void {
		const { editing, text } = this;
		A(editing !== null, "nothing is being edited");
		const { id } = editing;
		this.message = null;
		this.choosing_todo = false;
		this.#passing = false;
		this.#mark_typed();
		if (this.#new !== null) {
			this.#new.earlier = [];
		}
		const typed = this.#typed.get(id);
		if (typed === undefined) {
			this.#keep_typed(id, text);
		} else {
			typed.text = text;
			this.#save_typed(typed);
		}
		if (this.#new === null && text === as_typed(this.note_of(id)!.body) && !this.queue.writes(id)) {
			this.#forget_typed(id);
		}
	}

	/** @returns the newest draft of an edit to an entry which was left earlier, and whether it began from another body than the entry has now */
	#left_draft(id: number): { key: string; text: string; stale: boolean } | null {
		const prefix = `edit:${this.#note_id(id)}@`;
		const newest = Math.max(...draft_keys(prefix).map((key) => Number(key.slice(prefix.length))).filter(Number.isInteger));
		const key = prefix + newest;
		const text = load_draft(key);
		if (text === null) {
			return null;
		}
		if (text === as_typed(this.note_of(id)!.body)) {
			save_draft(key, "");
			return null;
		}
		return { key, text, stale: key !== this.#edit_key(id) || this.queue.writes(id) };
	}

	/** @returns whether an edit to the entry's body was left earlier as a draft */
	is_drafted(id: number): boolean {
		return !this.#typed.has(id) && saved_drafts.starting_with(`edit:${this.#note_id(id)}@`).length > 0;
	}

	// Editing

	#start_editing(id: number, caret: number): void {
		const note = this.note_of(id);
		if (note === undefined) {
			throw new RefusedError("A deleted entry can't be edited");
		}
		const left = this.#typed.has(id) ? null : this.#left_draft(id);
		if (left !== null) {
			this.#typed.set(id, { key: left.key, text: left.text, made: null });
		}
		this.selection = only(id);
		this.text = left?.text ?? as_typed(note.body);
		this.#passing = false;
		this.#mark_typed();
		this.editing = { id, caret: Math.min(caret, this.text.length), draft: left === null ? "none" : left.stale ? "stale" : "left" };
	}

	/**
	 * Save the entry being edited, if any, and stop editing it. A new one with
	 * nothing in it goes away. A draft which was left earlier, and was only
	 * passed through, stays a draft.
	 */
	leave(): void {
		const { editing, text } = this;
		if (editing === null) {
			return;
		}
		const { id } = editing;
		if (this.#new !== null) {
			if (NOTHING.test(text)) {
				this.#cancel_new();
				return;
			}
			this.#finish_new();
			return;
		}
		this.editing = null;
		const { body } = this.note_of(id)!;
		const changed = text !== as_typed(body);
		if (editing.draft === "stale") {
			this.#typed.delete(id);
			if (changed) {
				this.message = { text: "Not saved, as the entry was changed since you began to edit it. What you typed is kept as a draft.", undo: false };
			}
		} else if (editing.draft === "left" && this.#passing) {
			this.#typed.delete(id);
		} else if (text.trim() === "") {
			this.#forget_typed(id);
			this.message = { text: "An entry can't be empty. To delete it, press Delete.", undo: false };
		} else if (changed) {
			this.#do({ before: this.entries, after: this.entries, edits: [{ id, before: body, after: text }], made: null });
		}
	}

	/** Go back to the entry's text without the draft which was left earlier */
	discard(): void {
		const { editing } = this;
		A(editing !== null, "nothing is being edited");
		if (this.#new !== null) {
			this.#cancel_new();
			return;
		}
		this.#forget_typed(editing.id);
		this.#start_editing(editing.id, Infinity);
	}

	/** Have the text from a stale draft replace the entry's when it's left */
	replace(): void {
		const { editing, text } = this;
		A(editing !== null && editing.draft === "stale", "no stale draft is being edited");
		const { id } = editing;
		this.#forget_typed(id);
		this.#keep_typed(id, text);
		this.editing = { ...editing, draft: "none" };
	}

	// New entries

	/**
	 * Edit a new entry, which is already among `entries`
	 * @param made what the server hears of only once it's left
	 * @param text what it begins with
	 * @param left the key of the draft which it's from, or null
	 * @returns whether its draft is saved
	 */
	#begin_new(entries: Entries, made: Pick<NewEntry, "id" | "format" | "split">, text: string, caret: number, left: string | null = null): boolean {
		const { id, format, split } = made;
		const level = entries[index_of(entries, id)]!.level;
		this.#new = { id, format, split, level, tabs: 0, before: this.entries, from: this.selection, earlier: [] };
		this.store.related.notes[id] = { id, birth_time: new Date().toISOString(), parent_id: null, revision: 1, format, body: "", agent: null, reply_count: 0, source_url: null };
		if (split !== null) {
			this.#set_body(split.id, split.after);
		}
		// In alphabetical order, the drafts are in the order in which they were begun
		this.#typed.set(id, { key: left ?? `outline:${this.root_id}~${Date.now().toString(36)}${-id}`, text, made: null });
		this.#show(entries, only(id));
		this.text = text;
		this.editing = { id, caret, draft: left === null ? "none" : "left" };
		return this.#save_new();
	}

	/** Put in a new entry, and edit it */
	#add({ at, level }: NewPlace, text: string, caret: number, format: Format = "markdown", split: Split | null = null): void {
		this.#check_trouble();
		const id = this.#next_id--;
		this.#begin_new(insert_entry(this.entries, id, { at, level }), { id, format, split }, text, caret);
	}

	/** Take away the new entry, and undo what it changed */
	#cancel_new(): void {
		const { id, before, from, split } = this.#new!;
		this.#new = null;
		this.editing = null;
		this.#forget_typed(id);
		if (split !== null) {
			this.#set_body(split.id, split.before);
		}
		this.#show(before, from);
		delete this.store.related.notes[id];
	}

	/** Leave the new entry for the server to make */
	#finish_new(): void {
		const { id, format, before, from, split } = this.#new!;
		const { text } = this;
		this.#save_new();
		this.#new = null;
		this.editing = null;
		this.#set_body(id, text);
		const step = { before, after: this.entries, edits: split === null ? [] : [split], made: { id, body: text, format } };
		this.selection = from;
		this.#do(step, only(id));
	}

	/** Edit the new entry which was being typed when the page was left, or left with its page still to send it; returns whether there was one */
	#restore_new(): boolean {
		const keys = draft_keys(`outline:${this.root_id}~`);
		const drafts = keys.flatMap((key) => {
			const draft = parse_new_draft(load_draft(key)!);
			return draft === null ? [] : [{ ...draft, key }];
		});
		const last = drafts.at(-1);
		if (last === undefined) {
			return false;
		}
		const id = this.#next_id--;
		const id_of = (note_id: number): number => note_id === 0 ? id : note_id;
		const changes = last.changes.map(({ parent_id, before, after }) => ({ parent_id: id_of(parent_id), before, after: after.map(([child, skipped]): [number, number] => [id_of(child), skipped]) }));
		let entries: Entries | null = reinsert_entry(this.entries, id, changes);
		const split = entries !== null && last.split !== null && this.note_of(last.split.id)?.body === last.split.before ? last.split : null;
		try {
			entries ??= insert_entry(this.entries, id, place_after(this.entries, 0));
		} catch (error) {
			if (!(error instanceof RefusedError)) {
				throw error;
			}
			this.message = { text: `A new entry which you typed earlier is still a draft, as it can't be put back. ${error.message}.`, undo: false };
			return false;
		}
		const body = drafts.map((d) => d.body).reduce(join_drafts);
		// The others go only once their text is in this one
		if (this.#begin_new(entries, { id, format: last.format, split }, body, body.length, last.key)) {
			for (const key of keys) {
				if (key !== last.key) {
					save_draft(key, "");
				}
			}
		}
		return true;
	}

	/** Give the new entry the next of the levels it can have */
	#cycle_level(): void {
		const made = this.#new!;
		const { id } = made;
		const at = index_of(this.entries, id);
		const others = this.entries.filter((e) => e.id !== id);
		const above = this.rows[this.rows.findIndex((r) => r.id === id) - 1]!;
		const levels = tab_levels(made.level, above.level);
		for (const _ of levels) {
			const level = levels[made.tabs++ % levels.length]!;
			if (level === this.entries[at]!.level) {
				// The entry above is another one now, as when the last Tab unfolded it
				continue;
			}
			try {
				this.#change_tree(insert_entry(others, id, { at, level }));
				return;
			} catch (error) {
				if (!(error instanceof RefusedError)) {
					throw error;
				}
				// As when the entry above is deleted; try the level after it
			}
		}
	}

	/**
	 * Make a new entry right after the selected one, at its level
	 * @param caret where the caret is in the text being edited: what follows it goes into the new entry; null if nothing is edited
	 */
	#add_here(todo: string, caret: number | null): void {
		this.#check_trouble();
		const { editing } = this;
		const text = this.text;
		// What follows begins with its first line which isn't blank, whose indentation can mean something
		const cut = editing === null || caret === null || NOTHING.test(text) ? null : { left: text.slice(0, caret).trimEnd(), right: text.slice(caret).replace(/^(?:\s*\n|[ \t]+)/, "") };
		const at_start = cut !== null && cut.left === "";
		const splits = cut !== null && !at_start && cut.right.trim() !== "";
		if (at_start && this.selection.head === this.root_id) {
			throw new RefusedError("Nothing can go above the outline's first heading");
		}
		if (splits && editing!.draft === "stale") {
			throw new RefusedError("The entry was changed since you began to edit it, so it can't be split");
		}
		this.leave();
		const { head } = this.selection;
		const at = index_of(this.entries, head);
		if (at_start) {
			this.#add({ at, level: this.entries[at]!.level }, todo, todo.length);
			return;
		}
		const place = at !== 0 && this.folds.below.has(head) ? place_after(this.entries, at) : place_below(this.entries, at);
		if (!splits) {
			this.#add(place, todo, todo.length);
			return;
		}
		const { body, format } = this.note_of(head)!;
		this.#add(place, todo + cut.right, todo.length, format, { id: head, before: body, after: cut.left });
	}

	#add_after(todo: string): void {
		this.#check_trouble();
		this.leave();
		this.#add(place_after(this.entries, index_of(this.entries, this.selection.head)), todo, todo.length);
	}

	/** Put `text` into a new entry, the root's last child, and edit it */
	add_last(text: string): void {
		this.#attempt(() => {
			this.leave();
			this.#add(place_after(this.entries, 0), text, text.length);
		});
	}

	// Commands

	/** Select the entry at `at`, or say that there is none */
	#go(at: number, missing: string): void {
		if (at === -1) {
			throw new RefusedError(missing);
		}
		this.selection = only(this.entries[at]!.id);
	}

	/** Select the next row, or the previous one */
	#step_row(by: -1 | 1): void {
		const at = this.rows.findIndex((r) => r.id === this.selection.head);
		this.selection = only((this.rows[at + by] ?? this.rows[at])!.id);
	}

	#extend(by: -1 | 1): void {
		const at = sibling_of(this.entries, index_of(this.entries, this.selection.head), by);
		if (at === -1) {
			throw new RefusedError("There's no further entry at this level under the same parent");
		}
		this.selection = { anchor: this.selection.anchor, head: this.entries[at]!.id };
	}

	#fold(id: number, again: boolean): void {
		const at = index_of(this.entries, id);
		const note = this.note_of(id);
		const has_text = note !== undefined && render_entry(note.body, note.format, this.store.render_ctx).text.length > 0;
		const result = cycle_subtree(this.entries, this.folds, at, has_text, again);
		if (result === null) {
			throw new RefusedError("There's nothing to fold here");
		}
		this.#take_folds(result.folds);
		this.#cycled = { id, state: result.state };
	}

	/** Fold or unfold; if that hides the selected entry, select the nearest one above it in the tree */
	#take_folds(folds: Folds): void {
		const at = index_of(this.entries, this.selection.head);
		const shown = shown_at(this.entries, folds, at);
		if (shown !== at) {
			const { id } = this.entries[shown]!;
			// This can take away a new entry, but not one which that is under
			this.leave();
			this.selection = only(id);
		}
		this.#set_folds(folds);
	}

	#fold_all(): void {
		const { folds, state } = cycle_outline(this.entries, this.#cycled?.id === null ? this.#cycled.state : null);
		this.#take_folds(folds);
		this.#cycled = { id: null, state };
	}

	#shift(by: -1 | 1, whole: boolean): void {
		this.#check_trouble();
		const [first, last] = this.#selected;
		const { id } = this.entries[first]!;
		const alone = !whole && first === last;
		if (alone && this.folds.below.has(id) && end_of(this.entries, first) > first + 1) {
			throw new RefusedError("Hidden subtree: open it with Tab, or use Alt+Shift+← or Alt+Shift+→");
		}
		this.#change_tree(shift_levels(this.entries, first, last, by, !alone));
	}

	#move(by: -1 | 1): void {
		this.#check_trouble();
		this.#change_tree(move_subtrees(this.entries, ...this.#selected, by));
	}

	/** The ids of the siblings selected, without what's below them */
	#siblings(): number[] {
		const [first, last] = this.#selected;
		return this.entries.slice(first, last + 1).flatMap((e) => e.level === this.entries[first]!.level ? [e.id] : []);
	}

	/** @throws RefusedError unless the selected entries can have their TODO state changed */
	#check_markable(): void {
		this.#check_trouble();
		if (this.#siblings().some((id) => this.note_of(id) === undefined)) {
			throw new RefusedError("A deleted entry can't be marked");
		}
	}

	#mark(state: TodoState | null): void {
		this.#check_markable();
		const ctx = this.store.render_ctx;
		const { editing, text } = this;
		if (editing !== null) {
			const { format } = this.note_of(editing.id)!;
			const marked = text.trim() === "" ? (state === null ? "" : `${state} `) : with_todo_state(text, format, ctx, state) ?? "";
			this.text = marked;
			this.typed();
			// The caret stays where it was in what follows the state
			this.editing = { ...editing, caret: Math.max(0, editing.caret + marked.length - text.length) };
			return;
		}
		const bodies = this.#siblings().map((id) => {
			const { body, format } = this.note_of(id)!;
			return { id, before: body, after: with_todo_state(body, format, ctx, state) };
		});
		const edits = bodies.flatMap(({ id, before, after }) => after === null || after === before ? [] : [{ id, before, after }]);
		if (edits.length > 0) {
			this.#do({ before: this.entries, after: this.entries, edits, made: null });
		}
		if (bodies.some((b) => b.after === null)) {
			throw new RefusedError("An entry which has nothing but its TODO state keeps it");
		}
	}

	#cycle_todo(by: -1 | 1): void {
		this.#check_markable();
		const { body, format } = this.note_of(this.#siblings()[0]!)!;
		const states = [null, ...TODO_STATES];
		const at = states.indexOf(todo_state(body, format, this.store.render_ctx));
		this.#mark(states[(at + by + states.length) % states.length]!);
	}

	#remove(): void {
		this.#check_trouble();
		if (this.#new !== null && NOTHING.test(this.text)) {
			this.#cancel_new();
			return;
		}
		this.leave();
		const { entries } = this;
		const [first, last] = this.#selected;
		const after = delete_subtrees(entries, first, last);
		const count = entries.filter((e) => !e.deleted).length - after.filter((e) => !e.deleted).length;
		if (after.length === 0) {
			if (this.#options.confirm(`Delete ${count_of(count)}? Nothing is left of the outline then, so this can't be undone.`)) {
				this.queue.push({ before: entries, after, edits: [], made: null });
			}
			return;
		}
		if (count > MAX_UNASKED && !this.#options.confirm(`Delete ${count_of(count)}?`)) {
			return;
		}
		const near = [sibling_of(entries, last, 1), sibling_of(entries, first, -1)];
		for (let at = parent_of(entries, first); at !== -1; at = parent_of(entries, at)) {
			near.push(at);
		}
		const next = near.find((at) => at !== -1 && index_of(after, entries[at]!.id) !== -1);
		this.#do({ before: entries, after, edits: [], made: null }, only(entries[next ?? 0]!.id));
		this.message = { text: `Deleted ${count_of(count)}.`, undo: true };
	}

	/** Whether Ctrl+Z is the outline's, rather than the text's, whose last change it otherwise undoes */
	get undoes(): boolean {
		const next = this.#undo.at(-1);
		return this.editing === null || (this.#new === null ? next !== undefined && next !== this.#typed_at.undo : this.#new.earlier.length > 0);
	}

	/** Whether Ctrl+Shift+Z is the outline's, rather than the text's */
	get redoes(): boolean {
		const next = this.#redo.at(-1);
		return this.editing === null || (this.#new === null && next !== undefined && next !== this.#typed_at.redo);
	}

	#undo_last(): void {
		this.#check_trouble();
		if (this.#new !== null) {
			const earlier = this.#new.earlier.pop();
			if (earlier !== undefined) {
				this.#show(earlier, this.selection);
				this.#save_new();
				return;
			}
			if (NOTHING.test(this.text)) {
				this.#cancel_new();
				return;
			}
		}
		if (!this.undoes) {
			this.leave();
		}
		const done = this.#undo.pop();
		if (done === undefined) {
			throw new RefusedError("There's nothing to undo");
		}
		this.#redo.push(done);
		this.#take_step(reversed(done.step), done.before);
	}

	#redo_last(): void {
		this.#check_trouble();
		if (!this.redoes) {
			this.leave();
		}
		const done = this.#redo.pop();
		if (done === undefined) {
			throw new RefusedError("There's nothing to redo");
		}
		this.#undo.push(done);
		this.#take_step(done.step, done.after);
	}

	/**
	 * Do a command, on the selected entries
	 * @param caret where the caret is in the text being edited, or null
	 */
	run(command: OutlineCommand, caret: number | null = null): void {
		if (this.editing !== null && caret !== null) {
			this.editing.caret = caret;
		}
		const at = index_of(this.entries, this.selection.head);
		const commands: Record<OutlineCommand, () => void> = {
			next:             () => this.#step_row(1),
			previous:         () => this.#step_row(-1),
			next_sibling:     () => this.#go(sibling_of(this.entries, at, 1), "There's no next entry at this level under the same parent"),
			previous_sibling: () => this.#go(sibling_of(this.entries, at, -1), "There's no previous entry at this level under the same parent"),
			parent:           () => this.#go(parent_of(this.entries, at), "This is the outline's first heading"),
			extend_down:      () => this.#extend(1),
			extend_up:        () => this.#extend(-1),
			fold:             () => this.#new !== null && NOTHING.test(this.text) ? this.#cycle_level() : this.#fold(this.selection.head, this.#cycled?.id === this.selection.head && this.#cycled.state === "children"),
			fold_all:         () => this.#fold_all(),
			edit:             () => this.#start_editing(this.selection.head, Infinity),
			open:             () => {},
			escape:           () => this.editing === null ? this.selection = only(this.selection.head) : this.leave(),
			add_here:         () => this.#add_here("", caret),
			add_here_todo:    () => this.#add_here("TODO ", caret),
			add_after:        () => this.#add_after(""),
			add_after_todo:   () => this.#add_after("TODO "),
			promote:          () => this.#shift(-1, false),
			demote:           () => this.#shift(1, false),
			promote_subtree:  () => this.#shift(-1, true),
			demote_subtree:   () => this.#shift(1, true),
			move_up:          () => this.#move(-1),
			move_down:        () => this.#move(1),
			todo:             () => {
				this.#check_markable();
				this.choosing_todo = true;
			},
			next_todo:        () => this.#cycle_todo(1),
			previous_todo:    () => this.#cycle_todo(-1),
			remove:           () => this.#remove(),
			undo:             () => this.#undo_last(),
			redo:             () => this.#redo_last(),
		};
		this.#attempt(commands[command]);
	}

	/** Give the selected entries a TODO state, or take it from them */
	choose_todo(state: TodoState | null, caret: number | null = null): void {
		if (this.editing !== null && caret !== null) {
			this.editing.caret = caret;
		}
		this.#attempt(() => this.#mark(state));
	}

	/** Select an entry by a click, or edit it if it's the one selected */
	click(id: number): void {
		if (this.editing?.id === id) {
			return;
		}
		this.#attempt(() => {
			if (this.editing === null && !this.several && this.selection.head === id) {
				this.#start_editing(id, Infinity);
			} else {
				this.leave();
				this.selection = only(id);
			}
		});
	}

	/** Do what Tab does, to an entry whose marker was clicked */
	click_marker(id: number): void {
		const again = this.#cycled?.id === id && this.#cycled.state === "children";
		this.#attempt(() => this.#fold(id, again));
	}

	/**
	 * Leave the entry being edited, and edit the next one shown, or the
	 * previous one, which isn't deleted; if there's one
	 */
	edit_beside(by: -1 | 1): void {
		const at = this.rows.findIndex((r) => r.id === this.editing?.id);
		const beside = by === 1 ? this.rows.slice(at + 1) : this.rows.slice(0, at).toReversed();
		const next = beside.find((r) => !r.deleted);
		if (next !== undefined) {
			this.#attempt(() => {
				this.leave();
				this.#start_editing(next.id, by === 1 ? 0 : Infinity);
				this.#passing = true;
			});
		}
	}

	/** Whether the entry being edited is a new one with no text at all, which Backspace takes away */
	get is_blank_new(): boolean {
		return this.#new !== null && this.text === "";
	}

	/** Take away the new entry, and edit the entry above it, or the one which it was split from */
	erase_new(): void {
		const { split } = this.#new!;
		if (split === null) {
			this.edit_beside(-1);
		} else {
			this.#attempt(() => {
				this.leave();
				this.#start_editing(split.id, split.after.length);
			});
		}
	}

	/** Stop waiting for a key or a click: the outline lost the focus. What was edited is saved. */
	blurred(): void {
		this.choosing_todo = false;
		this.leave();
	}
}
