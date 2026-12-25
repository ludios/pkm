// Sends what an outline's commands did to the server, one step at a time and
// in order, and finds out what became of a step whose answer was lost. See
// docs/outline.md.

import { getLogger } from "@logtape/logtape";
import { A } from "ayy";
import { change_of, index_of, same_entries, type Entries, type OutlineAnswer, type OutlineChange, type OutlinePage, type Step } from "../outline.ts";
import { ApiError } from "./api.ts";

const log = getLogger(["pkm", "outline"]);

export interface Transport {
	/** Load the outline which a note is in */
	load(note_id: number): Promise<OutlinePage>;
	/** Make a change; rejects with an ApiError if the server refused it */
	change(change: OutlineChange): Promise<OutlineAnswer>;
}

export interface QueueListener {
	/** Called once the server has done a step */
	ondone(step: Step, answer: OutlineAnswer): void;
	/**
	 * Called when the server refused a step, once the queue is empty again
	 * @param why  what it said
	 * @param page the outline as it is now
	 */
	onrefused(why: string, page: OutlinePage): void;
}

/** @returns whether a request's failure leaves open what became of it, as when the network or a proxy failed */
function is_lost(error: unknown): boolean {
	return error instanceof ApiError ? [502, 503, 504].includes(error.status) : error instanceof TypeError || error instanceof DOMException || error instanceof SyntaxError;
}

/** @returns the entries with the ids of their notes */
function with_note_ids(entries: Entries, note_ids: ReadonlyMap<number, number>): Entries {
	return entries.map(({ id, level, deleted }) => ({ id: note_ids.get(id) ?? id, level, deleted }));
}

/**
 * @param note_ids the notes made for entries before `step`
 * @returns what the server would have answered to the step if `page`, loaded
 *          since, is as the step makes the outline; or else null
 */
function answer_from(page: OutlinePage, step: Step, note_ids: ReadonlyMap<number, number>): OutlineAnswer | null {
	const at = step.made === null || note_ids.has(step.made.id) ? -1 : index_of(step.after, step.made.id);
	const created_id = page.entries[at]?.id ?? null;
	const ids = created_id === null ? note_ids : new Map([...note_ids, [step.made!.id, created_id]]);
	const bodies = new Map(step.edits.map((e) => [ids.get(e.id) ?? e.id, e.after]));
	if (created_id !== null) {
		bodies.set(created_id, step.made!.body);
	}
	const notes = page.notes.filter((n) => bodies.has(n.id));
	const as_made = same_entries(with_note_ids(step.after, ids), page.entries) && notes.length === bodies.size && notes.every((n) => n.body === bodies.get(n.id));
	return as_made ? { created_id, notes, related: page.related } : null;
}

export class StepQueue {
	/** Why nothing is sent until retry() is called, or null */
	trouble = $state<string | null>(null);
	/** The notes which were made for entries, by the entries' negative ids */
	readonly note_ids = new Map<number, number>();

	readonly #transport: Transport;
	readonly #listener: QueueListener;
	/** The revision of each entry's note which the server is known to have, by the note's id */
	#revisions = new Map<number, number>();
	#root_id = 0;
	/** What the server hasn't done yet; the first is on its way, unless there's trouble */
	#steps: Step[] = [];
	#sending = false;
	/** Why the server refused the first step, if the outline couldn't be loaded after that */
	#refusal: string | null = null;
	#waiting: ((settled: boolean) => void)[] = [];

	constructor(transport: Transport, listener: QueueListener) {
		this.#transport = transport;
		this.#listener = listener;
	}

	/** Start from the outline as the server has it, with nothing to send */
	reset(page: OutlinePage): void {
		this.#root_id = page.entries[0]!.id;
		this.#revisions = new Map(page.notes.map((n) => [n.id, n.revision]));
		this.#steps = [];
		this.#refusal = null;
		this.trouble = null;
	}

	/** Whether the server has done everything */
	get empty(): boolean {
		return this.#steps.length === 0;
	}

	/** @returns whether a step which the server hasn't done yet makes the entry, or changes its body */
	writes(id: number): boolean {
		return this.#steps.some((s) => s.made?.id === id || s.edits.some((e) => e.id === id));
	}

	/** @returns the revision of a note which the server is known to have; undefined if the note isn't an entry's */
	revision_of(note_id: number): number | undefined {
		return this.#revisions.get(note_id);
	}

	push(step: Step): void {
		this.#steps.push(step);
		void this.#send();
	}

	/** Find out what became of the step whose answer was lost, and go on */
	async retry(): Promise<void> {
		if (this.trouble === null || this.#sending) {
			return;
		}
		this.trouble = null;
		this.#sending = true;
		try {
			await this.#recover(this.#refusal);
		} finally {
			this.#sending = false;
		}
		await this.#send();
	}

	/** @returns once there's nothing left to send, whether the server did all of it; or once there's trouble, false */
	settled(): Promise<boolean> {
		return this.#sending ? new Promise((resolve) => this.#waiting.push(resolve)) : Promise.resolve(this.empty);
	}

	/** Send the steps, unless they're being sent already */
	async #send(): Promise<void> {
		if (this.#sending) {
			return;
		}
		this.#sending = true;
		try {
			while (this.#steps.length > 0 && this.trouble === null) {
				await this.#send_first();
			}
		} finally {
			this.#sending = false;
			this.#settle(this.empty);
		}
	}

	/** Send the first step, and take in what became of it */
	async #send_first(): Promise<void> {
		const step = this.#steps[0]!;
		let answer: OutlineAnswer;
		try {
			answer = await this.#transport.change(change_of(this.#root_id, step, this.note_ids, this.#revisions));
		} catch (error) {
			if (is_lost(error)) {
				this.trouble = "The server didn't answer, so what you did last may not be saved.";
			} else {
				log.warn("a change to the outline of note {root_id} failed: {error}", { root_id: this.#root_id, error });
				await this.#recover(error instanceof ApiError ? error.message : String(error));
			}
			return;
		}
		this.#finish(step, answer);
	}

	/** Answer everyone who waits for settled() */
	#settle(done: boolean): void {
		for (const resolve of this.#waiting.splice(0)) {
			resolve(done);
		}
	}

	/** Take in that the server has done the first step */
	#finish(step: Step, answer: OutlineAnswer): void {
		A.eq(this.#steps.shift(), step);
		if (answer.created_id !== null) {
			this.note_ids.set(step.made!.id, answer.created_id);
		}
		// A note which the step only moved may have been edited elsewhere, which an edit from here must not overwrite unseen
		const changed = new Set([answer.created_id, ...step.edits.map((e) => this.note_ids.get(e.id) ?? e.id)]);
		for (const note of answer.notes) {
			if (changed.has(note.id)) {
				this.#revisions.set(note.id, note.revision);
			}
		}
		this.#listener.ondone(step, answer);
	}

	/**
	 * Load the outline, and see from it whether the server has done the first
	 * step. If it has, go on with the next; if it hasn't, with this one again.
	 * If the outline is neither as before the step nor as after it, or the
	 * step was refused, drop them all.
	 * @param refusal why the server refused the step; null if its answer was lost
	 */
	async #recover(refusal: string | null): Promise<void> {
		const step = this.#steps[0]!;
		let page: OutlinePage;
		try {
			page = await this.#transport.load(this.#root_id);
		} catch (error) {
			if (step.after.length === 0 && error instanceof ApiError && error.status === 404) {
				// Nothing is left of the outline, as the step would have it
				this.#finish(step, { created_id: null, notes: [], related: { notes: {}, tweet_notes: {} } });
				return;
			}
			this.#refusal = refusal;
			this.trouble = is_lost(error) || !(error instanceof Error) ? "The server didn't answer, so what you did last may not be saved." : error.message;
			return;
		}
		if (refusal === null) {
			const answer = answer_from(page, step, this.note_ids);
			if (answer !== null) {
				this.#finish(step, answer);
				return;
			}
			if (same_entries(with_note_ids(step.before, this.note_ids), page.entries)) {
				return;
			}
		}
		this.reset(page);
		this.#settle(false);
		this.#listener.onrefused(refusal ?? "The outline was changed elsewhere", page);
	}
}
