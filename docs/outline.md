# Outline: spec of the MVP

Not built yet. A third way to show a thread, beside flat and nested: as an outline which is edited in place, with the tree operations of org-mode and, where a browser allows them, its keys.

It's written from the Org manual's sections on [visibility cycling](https://orgmode.org/manual/Global-and-local-cycling.html), [motion](https://orgmode.org/manual/Motion.html), and [structure editing](https://orgmode.org/manual/Structure-Editing.html), and from org.el and org-cycle.el where the manual is vague.

The owner chose, on 2026-12-23:

- Each heading is a note, and `notes.parent_id` is the tree.
- Alt+←/→ changes the level of the heading alone, as in Org, and reparents whatever that calls for.
- A heading is either selected, when single letters are commands, or being edited.
- The order of siblings is kept in a table of its own.
- The timeline lists every heading, as it lists replies now.
- An entry is saved when it's left.
- On the iPhone, the selected heading has a row of buttons.
- TODO, DONE, and CANCELED, and moving several headings at once, are in the MVP. Other features are under "Later, maybe".

## Words

- **Entry**: a note shown in an outline. Its **heading** is the first line of its body, and its **text** is the rest. If the body begins with something which can't be split after a line (a code block, list, quote, or table), the heading is the note's `excerpt()`, and the text is the whole body.
- **Root**: the thread's first note, at level 0. The entries which reply to it are at level 1, and so on.
- **Subtree** of an entry: the entry and everything below it in the tree.
- **Document order**: the order of the entries from top to bottom when nothing is folded.

## Where it's shown

`/n/<id>?thread=outline` shows the whole thread which the note is in, with that note selected and the entries above it opened. The page's link between flat and nested becomes three: FLAT, NESTED, OUTLINE. It shows for a thread of one note too, as that's how an outline begins: post a note, open it, choose OUTLINE.

The outline replaces the box which continues the thread. "Quoted by" stays. A thread of more than 5000 notes isn't shown as an outline, and the page says so; measure before settling on that number.

## Selected or editing

One entry is always **selected**. Single letters are then commands, like Org's speed keys. Enter, or `e`, or a click on the selected heading, starts **editing** it: the entry becomes a textarea with its whole body, heading and text, whether or not the text was folded. Enter in it makes a new line, as in Org. The other entries stay rendered.

Escape goes one step out: from editing to selected, from several selected to one, and from one to leaving the outline, after which Tab moves the focus as on any page.

## Keys

Every key with Alt, Ctrl, or Tab works in both states, except where the table says otherwise. On a Mac, ⌘ stands for Ctrl.

| Org | here | does |
|---|---|---|
| `TAB` | Tab, `c` | fold or unfold the subtree |
| `S-TAB` | Shift+Tab, `C` | fold or unfold the whole outline |
| `C-c C-n`, `C-c C-p` | ↓ ↑, `n` `p`, `j` `k` | select the next or previous visible heading |
| `C-c C-f`, `C-c C-b` | `f` `b` | the next or previous sibling |
| `C-c C-u` | `u` | the parent |
| `M-RET` | Alt+Enter | new heading here; splits the entry at the caret |
| `C-RET` | Ctrl+Enter, `i` | new heading after the subtree |
| `M-S-RET`, `C-S-RET` | Alt+Shift+Enter, Ctrl+Shift+Enter | the same two, starting with TODO |
| `M-LEFT`, `M-RIGHT` | Alt+← Alt+→, `l` `r` | promote or demote the heading alone |
| `M-S-LEFT`, `M-S-RIGHT` | Alt+Shift+← Alt+Shift+→, `L` `R` | promote or demote the subtree |
| `M-UP`, `M-DOWN` | Alt+↑ Alt+↓, `U` `D` | move the subtree past its previous or next sibling |
| `C-c C-t`, `S-RIGHT` | `t`, Shift+→ (selected only) | next TODO state |
| `S-LEFT` | Shift+← (selected only) | previous TODO state |
| `C-c @` | Shift+↑ Shift+↓ (selected only) | select one more sibling, or one fewer |
| `C-c C-x C-w` | Delete, Backspace (selected only) | delete the subtree |
| `C-/` | Ctrl+/, Ctrl+Z | undo; Ctrl+Shift+Z redoes |
| | Enter, `e` | edit |
| | `o` | open the note's page |

- `j` and `k` do what they do in the rest of pkm, not what Org's speed keys do with them (go to a heading, and cut the subtree). `n` means the next heading only while the outline has the focus; elsewhere it still goes to the composer.
- Org's `C-c` chords can't be kept: Ctrl+C copies, and Firefox doesn't let a page take over Ctrl+N or Ctrl+W.
- While editing, ↑ and ↓ move the caret. When the caret has nowhere further to go in the textarea, they edit the previous or next visible entry.
- The outline handles Alt+← and Alt+→ even when the command can't be done, because the browser would otherwise go Back or Forward.
- `?` lists these keys too.

## Levels and parents

Promoting and demoting never change the document order, only levels. One rule then gives every parent, as it does in an org file:

> An entry's parent is the nearest entry above it which has a lower level.

Org allows a gap, such as a level-3 heading directly under a level-1 heading. A tree of parents can't store one, so the entry is then shown one level below its parent. That is the only difference from Org.

**Demoting** X, which follows its sibling S and has a child C:

	before        Alt+→ on X      Alt+Shift+→ on X
	S             S               S
	X               X               X
	  C             C                 C
	Y             Y               Y

- An entry with no sibling above it has nothing to go under, so Alt+Shift+→ is refused. Alt+→ then leaves the entry where it is, but its children become its siblings; it's refused if there are none.
- Alt+→ on an entry whose children are folded away is refused, as in Org: "Hidden subtree: open it with Tab, or use Alt+Shift+→".

**Promoting** X makes its later siblings its children, because they come after it at what is now a lower level. Org does the same:

	before        Alt+← or Alt+Shift+← on X
	P             P
	  X           X
	    C           C
	  Y             Y
	Q             Q

- Promoting the heading alone and promoting its subtree give the same tree, because C can't stay two levels below X. (Checked on every tree of up to 8 entries.)
- Demoting X again doesn't give Y back to P, in Org either. Undo does.
- An entry at level 1 can't be promoted, as it would leave the outline.

**Moving** up or down swaps the subtree with its previous or next sibling's subtree. At the first or last sibling it's refused, as in Org: "Can't move past the parent or the end".

The root can be edited, folded, and given a TODO state, but it can't be moved, promoted, demoted, or deleted here.

A refused command changes nothing and says why, in a line at the bottom of the window. A deleted note can still be in the outline, shown as DELETED with its replies below it. The database doesn't let a deleted note change, so a command which would give it another parent or other text is refused.

A moved or demoted entry always stays visible: if its new parent was folded, that opens.

## Several at once

Shift+↑ and Shift+↓ extend the selection to siblings of the selected entry, each with its subtree. This is what repeating `C-c @` does in Org. The selection doesn't go past the parent.

Moving swaps the whole run with the sibling before or after it. Promote and demote, with or without Shift, take the subtrees along. A TODO key gives every selected entry the state which the first one gets. Delete deletes all of them. Selecting with a click, or any key which moves without Shift, goes back to one entry.

## New headings

- **Ctrl+Enter, `i`**: after the subtree, at the same level. On the root: as its last child.
- **Alt+Enter**: right after the entry in document order, at the same level. While editing, what follows the caret goes into the new entry. With the caret at the very start, the new entry goes above instead.
	- By the rule for parents, the entry's visible children then belong to the new entry, as in Org. If they're folded away, the new entry goes after the subtree instead, also as in Org.
	- On the root: as its first child.
	- When the entry is selected and not being edited, it's as if the caret were at its end.
- A new entry is being edited at once. Until it has text, it's only in the browser, along with any change which it made to its neighbors' parents.
	- Tab moves it through the levels it can have: under the entry above; then up a level at a time to level 1; then back where it began.
	- Leaving it empty, or with only a TODO keyword, removes it, and the outline is again as it was before. Backspace in an empty one does that too, and goes on editing the entry above.

## Folding

Tab goes through Org's three states, by Org's rule:

1. If the entry's text and children are all hidden: **CHILDREN**, which shows its text and its children's headings, with the children folded. An entry without children goes straight to SUBTREE.
2. If the key before this one was also Tab, and it showed CHILDREN: **SUBTREE**, which shows everything below.
3. Otherwise: **FOLDED**, which shows only the heading.

Shift+Tab goes to **OVERVIEW** (the root's heading and those at level 1). Pressed again at once, it goes to **CONTENTS** (every heading, without text), and then to **SHOW ALL**.

- A marker before each heading says whether it's folded, open, or has nothing to fold. A click or tap on it does what Tab does. `…` after a heading says that something is hidden, as in Org.
- If the selected entry gets hidden, the nearest visible entry above it in the tree is selected. If it was being edited, it's saved first.
- What is folded is kept in this browser's localStorage, for each root, by note id, so moving an entry doesn't unfold it. An outline seen for the first time shows everything, which is Org's default.

## TODO states

The state is the first word of the body, in capitals, as in Org: `TODO`, `DONE`, or `CANCELED`, followed by a space or the end of the line. So it can be typed, searched for, and seen in the timeline and by the CLI, and changing it is an ordinary edit which makes a revision.

The keys go through: unmarked, TODO, DONE, CANCELED, unmarked. TODO is shown in the accent color. DONE and CANCELED are muted, with their headings.

## Saving

- Every keystroke is saved as a draft in localStorage, under the same key as an edit elsewhere in pkm, so either place can go on with it. A new entry's draft is kept with its place, so that a reload while it's being typed brings back both; if the place is gone, the entry comes back as the root's last child.
- An entry is saved when it's left: by Escape, by selecting or editing another entry, by making a new one, or when the focus goes elsewhere in the page. Switching to another window or tab isn't leaving. If the text didn't change, nothing is sent.
- Every command shows its result at once. What it changed is sent as one request, and requests go one at a time, in order.
- If the server can't be reached, the outline stops taking commands, says so, and offers TRY AGAIN, which resends from the request which failed. Closing the page while something is unsent asks first.
- If the server refuses a change because the outline changed elsewhere, the outline is loaded again and says so. What was typed stays as a draft on its entry. The undo steps are dropped.
- An entry can't be saved empty. Emptying one and leaving it brings its old text back, and says to use Delete.

## Undo

Ctrl+Z undoes the last command: a move, promotion, demotion, new heading, deletion, TODO change, or saved edit. The last 100 commands on this page can be undone. Undoing an edit makes another revision.

While editing, Ctrl+Z is the browser's own undo of typing, unless the last thing done was a command which changed the tree, which it then undoes.

Deleting doesn't ask first, because it can be undone. It says how many entries it deleted, with UNDO beside that.

## Touch and mouse

A tap or click on a heading selects it, and another one edits it. A link in a heading still opens.

Under the selected heading is a row of buttons: ← → ↑ ↓ TODO NEW DELETE. The arrows promote, demote, and move the whole subtree, and NEW makes a heading after the subtree. They're the same with a mouse. They stay while editing, and a press on one doesn't take the focus from the textarea.

## Storage

```sql
-- Where a note comes among the notes which reply to the same note, once an
-- outline has put those in order. A note without a row comes after the ones
-- which have one, by birth_time; so a thread which was never an outline has
-- no rows, and a new reply comes last. When the note moves to another parent,
-- its row is replaced, or deleted, as its position was among its old siblings.
-- Deliberately apart from notes: a reordering would otherwise put a copy of
-- each sibling's body in notes_history. No history here, so notes__as_of(t)
-- shows who replied to what at t, but not in which order.
CREATE TABLE note_positions (
	note_id   int  PRIMARY KEY REFERENCES notes (id) ON DELETE CASCADE,
	-- 1 for the first. Numbers may be missing, and two siblings may share one,
	-- as when one of them was deleted and later undeleted; then birth_time decides.
	position  int  NOT NULL CHECK (position >= 1 AND position < 1000000000)
);

CREATE TRIGGER note_positions_check_update
	BEFORE UPDATE ON note_positions
	FOR EACH ROW
	WHEN (OLD.note_id != NEW.note_id)
	EXECUTE FUNCTION raise_exception('cannot change note_id');

CREATE TRIGGER note_positions_forbid_truncate
	BEFORE TRUNCATE ON note_positions
	EXECUTE FUNCTION raise_exception('truncate is forbidden');

-- Set the index to use for future CLUSTER operations
ALTER TABLE note_positions CLUSTER ON note_positions_pkey;
```

Siblings are ordered by `position NULLS LAST, birth_time, id`. The nested layout uses that order too, so that it agrees with the outline; the flat one stays in time order.

A change to the order of a note's children numbers all of them again from 1. Tried on the real schema: 3–5 ms for 1000 siblings, and nothing added to `notes_history`.

`move_note`, which MOVE and the CLI use, deletes the note's row, so the note comes last under its new parent.

## Server

`POST /api/outline` takes one command's changes and makes all of them or none:

```ts
interface OutlineChange {
	/** The thread's first note */
	root_id:  number;
	/** The entry to make, which `children` calls 0, or null */
	create:   { body: string } | null;
	edits:    { id: number; body: string; expected_revision: number }[];
	/** For each entry whose children change: the ids of all the children which the thread shows, in order */
	children: { parent_id: number; before: number[]; after: number[] }[];
	/** Entries to delete, and deleted ones to bring back */
	delete:   number[];
	restore:  number[];
}
```

- It answers with the notes made and edited, and what they refer to, as `/api/notes` does.
- Every id must be in the root's thread. Together, the `before` lists hold the same ids as the `after` lists, except for 0.
- It locks the root's row, so changes to one outline happen one after another. If a `before` list isn't what the database has, or a revision isn't the expected one, it answers 409. So a request which is sent twice, because its answer was lost, isn't done twice.
- It does the parts in this order: restore, create, edits, children, delete, because a deleted note can't be given another parent.
- Undoing a change of children is the same request with `before` and `after` swapped.
- All of the new parents are set by one UPDATE, as `notes_check_ancestors` runs after the statement and could take a half-made change for a cycle.

## Code

- `schema/note_positions.sql`, and its tests.
- `src/lib/outline.ts`: the commands, as functions from a list of `{ id, level }` to a new list and an `OutlineChange`, without DOM or Svelte. `nest()` already makes such a list.
- `src/lib/server/outline.ts`: `change_outline`.
- `src/lib/client/outline.svelte.ts`: a class with the selection, the entry being edited, what is folded, the undo steps, and the queue of requests.
- `src/lib/components/Outline.svelte` and `OutlineEntry.svelte`: a flat keyed list of the visible entries, indented by level, with ARIA's `tree` roles.
- `Composer.svelte` gives up its textarea, with its growing, its draft, and the `[[` picker, to a component which the outline shares.
- `+layout.svelte` ignores a key which something on the page has already handled (`event.defaultPrevented`).

Svelte is fast enough: in a trial with 10,000 rows of plain text in Chrome, a move took 6–17 ms and a keystroke 2 ms.

## Traps

- Svelte moves a row with `insertBefore`, which takes the focus from a textarea inside it. In the trial, moving the edited row down lost the focus, and moving it up didn't. So focus the textarea again after a move, and don't take that blur for leaving the entry.
- On an iPhone, Done on the keyboard blurs the textarea while the window keeps the focus, and does count as leaving.
- Check by hand, in Chrome and Firefox with a window, that the page gets Alt+←, Alt+→, and Ctrl+Enter. Firefox's source doesn't reserve Alt+←; Chrome's wasn't checked. On a desktop where Alt+Shift switches the keyboard layout, use `L` and `R`.

## Tests

- With fast-check, on any tree: promoting and demoting keep the document order; down then up changes nothing; each command then undo changes nothing; `before` and `after` hold the same ids; every parent follows the rule.
- The examples above, one by one.
- `change_outline`: a stale `before`, a stale revision, an id from another thread or owner, a deleted entry given another parent, and that nothing is done when one part fails.
- In a browser: Alt+↓ while typing keeps the focus and the caret; Alt+← on a level-1 entry doesn't go Back; a reload shows the same tree and folds; two tabs which both change the outline.

## Later, maybe

- Cut, copy, and paste of subtrees as text with stars or `#`, which would also bring in org files.
- Narrowing to a subtree.
- Refiling: moving a subtree under a heading found by searching, even in another outline.
- Other keywords, priorities, tags, dates, and an agenda.
- Showing only the entries which match a search, with those above them (Org's sparse trees), or only the TODOs.
- Sorting siblings; list items as entries; checkboxes; dragging with the mouse.
- Backspace at the start of an entry joining it to the one above.
- Remembering that a thread was last shown as an outline.
- A CLI command which prints an outline and changes it.
- Keeping new headings out of the timeline, if they crowd it.
