import { error, json } from "@sveltejs/kit";
import { FORMATS, type Format } from "#lib/note.ts";
import type { OutlineChange, Place } from "#lib/outline.ts";
import { api_error, db, is_note_number, origins_for, owner_id } from "#lib/server/app.ts";
import { change_outline, get_outline } from "#lib/server/outline.ts";
import type { RequestHandler } from "./$types";

/** @returns whether `value` is an object, whose fields may be anything */
function is_record(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

/** @returns `value`, if it's an array in which each item passes `is_item`; otherwise throws a 400 */
function array_of<T>(value: unknown, name: string, is_item: (item: unknown) => item is T): T[] {
	if (!Array.isArray(value) || !value.every(is_item)) {
		error(400, `${name} isn't as an outline's change has it`);
	}
	return value;
}

/** @returns whether `value` is an entry of a change's lists: a note's id, or 0 for the entry which the change makes */
function is_entry_id(value: unknown): value is number {
	return value === 0 || is_note_number(value);
}

function is_place(value: unknown): value is Place {
	return Array.isArray(value) && value.length === 2 && is_entry_id(value[0]) && Number.isInteger(value[1]) && value[1] >= 0 && value[1] < 1000;
}

function is_children_change(value: unknown): value is OutlineChange["children"][number] {
	return is_record(value) && is_entry_id(value["parent_id"]) && typeof value["parent_deleted"] === "boolean"
		&& [value["before"], value["after"]].every((places) => Array.isArray(places) && places.every(is_place));
}

function is_edit(value: unknown): value is OutlineChange["edits"][number] {
	return is_record(value) && is_note_number(value["id"]) && typeof value["body"] === "string" && is_note_number(value["expected_revision"]);
}

function is_delete(value: unknown): value is OutlineChange["delete"][number] {
	return is_record(value) && is_note_number(value["id"]) && is_note_number(value["expected_revision"]);
}

/**
 * @param input a request's JSON
 * @throws a 400 unless it's an OutlineChange
 */
function parse_change(input: unknown): OutlineChange {
	if (!is_record(input) || !is_note_number(input["root_id"])) {
		error(400, "root_id should be a note's id");
	}
	const create = input["create"];
	if (create !== null && (!is_record(create) || typeof create["body"] !== "string" || !FORMATS.includes(create["format"] as Format))) {
		error(400, "create should be null, or the new entry's body and format");
	}
	const children = array_of(input["children"], "children", is_children_change);
	const made = children.flatMap((c) => c.after).filter(([id]) => id === 0).length;
	const as_parent = children.some((c) => c.parent_id === 0);
	if (made !== (create === null ? 0 : 1) || (create === null && as_parent) || children.some((c) => c.before.some(([id]) => id === 0))) {
		error(400, "the new entry should be in one of the lists, as 0, and only if there is one");
	}
	return {
		root_id:  input["root_id"],
		create:   create as OutlineChange["create"],
		edits:    array_of(input["edits"], "edits", is_edit),
		children,
		delete:   array_of(input["delete"], "delete", is_delete),
		restore:  array_of(input["restore"], "restore", is_note_number),
	};
}

/** The outline of the thread which the note ?note= is in, as it is now */
export const GET: RequestHandler = async ({ url, locals }) => {
	const id = Number(url.searchParams.get("note"));
	if (!is_note_number(id)) {
		error(400, "note should be a note's id");
	}
	try {
		return json(await get_outline(db(), owner_id(locals), id, origins_for(url)));
	} catch (e) {
		return api_error(e);
	}
};

/** Make all of an OutlineChange, or none of it. Answers with an OutlineAnswer. */
export const POST: RequestHandler = async ({ request, url, locals }) => {
	const change = parse_change(await request.json());
	try {
		return json(await change_outline(db(), owner_id(locals), change, origins_for(url)));
	} catch (e) {
		return api_error(e);
	}
};
