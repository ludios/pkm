# Outline: spec of the MVP

Not built yet. A third way to show a thread, beside flat and nested: as an outline which is edited in place, with the tree operations of org-mode and, where a browser allows them, its keys.

It's written from the Org manual's sections on [visibility cycling](https://orgmode.org/manual/Global-and-local-cycling.html), [motion](https://orgmode.org/manual/Motion.html), and [structure editing](https://orgmode.org/manual/Structure-Editing.html), and from org.el and org-cycle.el where the manual is vague.

The owner chose, on 2026-12-23:

- Each heading is a note, and `notes.parent_id` is the tree.
- Alt+←/→ changes the level of the heading alone, as in Org, and reparents whatever that calls for. Alt+← and then Alt+→ gives back the same outline, as in Org.
- A heading is either selected, when single letters are commands, or being edited.
- The order of siblings is kept in a table of its own. On 2026-12-25: as an array for each parent, not a position for each note.
- The timeline lists every heading, as it lists replies now.
- An entry is saved when it's left.
- On the iPhone, the selected heading has a row of buttons.
- TODO, DONE, and CANCELED, and moving several headings at once, are in the MVP. Other features are under "Later, maybe".
- On 2026-12-25: `t t` marks a heading TODO, `t d` DONE, and `t c` CANCELED.

## Words

- **Entry**: a note shown in an outline. Its **heading** is the first line of its body, and its **text** is the rest. The body is split there only if its first line can be rendered apart from the rest: it's a `#` heading, or a line of a paragraph whose emphasis doesn't run on into the next line. Otherwise, as with a code block, list, quote, or table, the heading is the note's `excerpt()`, and the text is the whole body.
- **Root**: the thread's one note which isn't a reply, at level 0. It's usually the oldest, but not always, as an old note can be moved under a newer one. The entries which reply to it are at level 1, and so on, unless levels are skipped (see Levels and parents).
- **Siblings**: entries with the same parent, at the same level.
- **Subtree** of an entry: the entry and everything below it in the tree.
- **Document order**: the order of the entries from top to bottom when nothing is folded.

## Where it's shown

`/n/<id>?thread=outline` shows the whole thread which the note is in, with that note selected and everything it's nested under opened. The page's link between flat and nested becomes three: FLAT, NESTED, OUTLINE. It shows for a thread of one note too, as that's how an outline begins: post a note, open it, choose OUTLINE.

The outline replaces the box which continues the thread. "Quoted by" stays, and QUOTE there puts the URL into the entry being edited, or else into a new one, the root's last child.

Elsewhere, the box which continues a thread and ADD TO THREAD reply to the thread's newest note. In an outline, that would put a passing thought under whichever heading was written last. So in a thread where any note has a row in `child_orders`, they reply to the root.

A thread of more than 5000 notes isn't shown as an outline, and the page says so. At that size an outline refuses to make another heading. Measure before settling on the number.

## Selected or editing

While the outline has the focus, one entry is **selected**, or several siblings are. Single letters are then commands, like Org's speed keys. Enter, or `e`, or a click on the selected heading, starts **editing** it: the entry becomes a textarea with its whole body, heading and text, whether or not the text was folded. Enter in it makes a new line, as in Org. The other entries stay rendered.

While the `[[` list of notes is open in the textarea, the keys which it uses (↑ ↓ Enter Tab Escape) are the list's.

Escape goes one step out: from editing to selected, from several selected to one, and from one to leaving the outline, after which Tab moves the focus as on any page.

## Keys

Every key with Alt, Ctrl, or Tab works in both states, except where the table or the list below it says otherwise. On a Mac, ⌘ stands for Ctrl.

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
| `C-c C-t t`, `C-c C-t d`, `C-c C-t c` | `t t`, `t d`, `t c` (selected only) | mark TODO, DONE, or CANCELED |
| `C-c C-t SPC` | `t Space` (selected only) | remove the TODO state |
| `S-RIGHT`, `S-LEFT` | Shift+→ Shift+← (selected only) | next or previous TODO state |
| `C-c @` | Shift+↑ Shift+↓ (selected only) | select one more sibling, or one fewer |
| `C-c C-x C-w` | Delete, Backspace (selected only) | delete the subtree |
| `C-/` | Ctrl+/, Ctrl+Z | undo; Ctrl+Shift+Z redoes |
| | Enter, `e` | edit |
| | `o` | open the note's page |

- `j` and `k` do what they do in the rest of pkm, not what Org's speed keys do with them (go to a heading, and cut the subtree). `n` means the next heading only while the outline has the focus; elsewhere on its page, it gives the outline the focus.
- Org's `C-c` chords can't be kept: Ctrl+C copies, and Firefox doesn't let a page take over Ctrl+N or Ctrl+W.
- On a Mac, the Alt keys with arrows work only when an entry is selected. While editing, they stay the system's keys for moving and selecting by word and paragraph. (Back is ⌘+[ there.)
- Holding down Delete or Backspace deletes one subtree, not one after another.
- While editing, ↑ and ↓ move the caret. When the caret has nowhere further to go in the textarea, they edit the previous or next visible entry.
- Except while editing on a Mac, the outline handles Alt+← and Alt+→ even when the command can't be done, because the browser would otherwise go Back or Forward.
- `?` lists these keys too.

## Levels and parents

Promoting and demoting never change the document order, only levels. One rule then gives every parent, as it does in an org file:

> An entry's parent is the nearest entry above it which has a lower level.

As in Org, an entry can be more than one level below its parent, such as a level-3 heading directly under a level-1 one. It's shown at its own level, and the levels which are skipped are stored with it. So an outline behaves as the same headings would in an org file. In particular, Alt+← and then Alt+→, or the other way around, gives back the same outline. (Checked with every command on every outline of up to 6 entries and 5 levels.)

**Demoting** X, which follows its sibling S and has a child C:

	before        Alt+→ on X      Alt+Shift+→ on X
	S             S               S
	X               X               X
	  C             C                 C
	Y             Y               Y

**Promoting** X, which has a child C. Y comes after X at what is now a lower level, so it becomes X's child, as in Org:

	before        Alt+← on X      Alt+Shift+← on X
	P             P               P
	  X           X               X
	    C             C             C
	  Y             Y               Y
	Q             Q               Q

- After Alt+←, C and Y are both children of X, but C is two levels below it. Alt+→ on X then makes C its only child again, and Y is P's.
- After Alt+Shift+←, Alt+Shift+→ takes Y along under X, as in Org. Undo gives Y back to P.
- An entry can be demoted even if there's nothing above it to go under, as in Org. Its parent stays the same, and it skips a level.
- Alt+← and Alt+→ on an entry whose children are folded away are refused, as in Org: "Hidden subtree: open it with Tab, or use Alt+Shift+← or →".
- If X was folded, it opens to CHILDREN when Alt+Shift+← gives it Y, so that Y doesn't disappear.
- An entry at level 1 can't be promoted, as it would leave the outline.

**Moving** up or down swaps the subtree with its previous or next sibling's subtree. If it doesn't have one there at its own level, that's refused, as in Org: "Can't move past the parent or the end".

The root can be edited, folded, and given a TODO state, but it can't be moved, promoted, demoted, or deleted here. An edit or a TODO key on a deleted root is refused, as on any deleted note.

A refused command changes nothing and says why, in a line at the bottom of the window. A deleted note can still be in the outline, shown as DELETED with its replies below it. The database doesn't let a deleted note change, so a command which would give it another parent or other text is refused. So is putting an entry under it, as REPLY and MOVE refuse that too; only undo does it.

A demoted entry always stays visible: if its new parent was folded, that opens.

## Several at once

Shift+↑ and Shift+↓ extend the selection to siblings of the selected entry, each with its subtree. This is what repeating `C-c @` does in Org. The other end stays where the selection began, so the opposite key takes the last one off again. The selection doesn't go past the parent, or on to another level.

Moving swaps the whole run with the sibling before or after it. Promote and demote, with or without Shift, take the subtrees along. `t d` and the like mark every selected entry. Shift+→ and Shift+← give all of them the state which the first one gets. Delete deletes all of them. Selecting with a click, or any key which moves without Shift, goes back to one entry.

## New headings

- **Ctrl+Enter, `i`**: after the subtree, at the same level. On the root: as its last child.
- **Alt+Enter**: right after the entry in document order, at the same level. While editing, what follows the caret goes into the new entry. With the caret at the very start, the new entry goes above instead, except on the root, where that's refused.
	- By the rule for parents, the entry's visible children then belong to the new entry, as in Org. If they're folded away, the new entry goes after the subtree instead, also as in Org.
	- On the root: as its first child.
	- When the entry is selected and not being edited, it's as if the caret were at its end.
- An entry split from another has its format, as an imported tweet is `text`. Other new entries are `markdown`.
- A new entry is being edited at once. Until it's left, it's only in the browser, along with any change which it made to its neighbors' parents, and, after a split, to the text of the entry which was split. Leaving it sends all of that in one request, so an entry is never saved with half of its text missing.
	- While it's empty, Tab moves it through the levels it can have: under the entry above; then up a level at a time to level 1; then back where it began.
	- Leaving it empty, or with only a TODO keyword, removes it, and the outline is again as it was before, with the split undone. Backspace in an empty one does that too, and goes on editing the entry above.

## Folding

Tab goes through Org's three states, by Org's rule:

1. If the entry's text and children are all hidden: **CHILDREN**, which shows its text and its children's headings, with the children folded. An entry without children goes straight to SUBTREE.
2. If the command before this one was also Tab on this entry (or `c`, or a click on its marker), and it showed CHILDREN: **SUBTREE**, which shows everything below.
3. Otherwise: **FOLDED**, which shows only the heading.

Shift+Tab goes to **OVERVIEW** (the headings of the root and its children). Pressed again at once, it goes to **CONTENTS** (every heading, without text), and then to **SHOW ALL**.

- A marker before each heading says whether it's folded, open, or has nothing to fold. A click or tap on it does what Tab does. `…` after a heading says that something is hidden, as in Org.
- If the selected entry gets hidden, the nearest visible entry above it in the tree is selected. If it was being edited, it's saved first.
- What is folded is kept in this browser's localStorage, for each root, by note id, so moving an entry doesn't unfold it. An outline seen for the first time shows everything, which is Org's default.

## TODO states

The state is the first word of the body, in capitals, as in Org: `TODO`, `DONE`, or `CANCELED`, followed by a space or the end of the line. So it can be typed, searched for, and seen in the timeline and by the CLI, and changing it is an ordinary edit which makes a revision.

If the heading can't be split from the text (see Words), or is only a note's URL, which shows that note, the keys put the word on a line of its own above, with a blank line after it, so that the rest is rendered as before.

`t` and then a second key sets the state, as `C-c C-t` does in Org when the states are given the letters t, d, and c. It's one change, and so one revision, whatever the state was before.

- After `t`, the line at the bottom of the window lists the second keys: `t` TODO, `d` DONE, `c` CANCELED, Space none. The wait for the second key doesn't time out.
- Any other key, such as Escape, cancels the `t` and does nothing else. So does a click, except that the click still does what it does. Pressing Shift or another modifier by itself doesn't count as a key, and neither do the repeats of a `t` which is held down.
- Setting the state which an entry already has changes nothing.

Shift+→ and the TODO button go through: unmarked, TODO, DONE, CANCELED, unmarked. Shift+← goes the other way. If the word is all there is, they skip unmarked, and `t Space` is refused, as a note can't be empty. While editing, the TODO button changes the word in the textarea.

TODO is shown in the accent color. DONE and CANCELED are muted, with their headings.

## Saving

- Every keystroke is saved as a draft in localStorage, as elsewhere in pkm, under the same key: `edit:<id>@<the revision it began from>`. A new entry's draft is kept with its place and what it was split from, so that a reload while it's being typed brings all of that back; if the place is gone, the entry comes back as the root's last child.
- An entry is saved when it's left: by Escape, by selecting or editing another entry, by making a new one, or when the focus goes elsewhere in the page. Switching to another window or tab isn't leaving. If the text didn't change, nothing is sent.
- If editing begins with a draft which was left earlier, the entry says so and offers DISCARD. If the note has changed since that draft began, leaving the entry doesn't save it: the entry also shows the note's current text, and offers REPLACE.
- Every command shows its result at once and goes into a queue, from which one request is sent at a time. A command is turned into a request only when its turn comes, as it may need the id of an entry which an earlier one made, or the revision which an earlier edit led to. Undo steps get their ids and revisions in the same way.
- If an answer doesn't come within 15 seconds, the outline stops taking commands, says so, and offers TRY AGAIN, which first loads the outline. If that is still as before the request, it's sent again; if it's already as the request would make it, the queue goes on after it; otherwise it counts as refused.
- If the server refuses a request, because the outline changed elsewhere or for any other reason, the outline is loaded again and says why. The rest of the queue and the undo steps are dropped. What was typed stays as a draft.
- Following a link in pkm waits until the queue is empty, and closing the page before that asks first, where the browser allows it. An iPhone may close a page without asking, and then the last moves can be lost, but not text.
- An entry can't be saved empty. Emptying one and leaving it brings its old text back, and says to use Delete.

## Undo

Ctrl+Z undoes the last command: a move, promotion, demotion, new heading, deletion, TODO change, or saved edit. The last 100 commands on this page can be undone. Undoing an edit makes another revision.

While editing, Ctrl+Z is the browser's own undo of typing, unless the last thing done was a command which changed the tree, which it then undoes.

Deleting up to 10 entries doesn't ask first, because it can be undone. Deleting more does, because the undo steps are only on this page, and nothing else in pkm brings a deleted note back. It says how many entries it deleted, with UNDO beside that. Notes in the subtree which were deleted before aren't counted, and undo doesn't bring them back. The next sibling is then selected, or else the previous one, or the parent. If the page's own note was deleted, the URL becomes the root's, as a reload would otherwise leave the outline.

## Touch and mouse

A tap or click on a heading selects it, and another one edits it. A link in a heading still opens.

Under the selected heading is a row of buttons: ← → ↑ ↓ TODO NEW DELETE UNDO. The arrows promote, demote, and move the whole subtree, and NEW makes a heading after the subtree. They're the same with a mouse. They stay while editing, and a press on one doesn't take the focus from the textarea.

## Storage

```sql
-- The order which an outline gave to a note's children, the notes which reply to
-- it. notes.parent_id says which notes those are: an id here which isn't a child's,
-- as after the note moved elsewhere, is ignored, and a child which isn't here comes
-- after the ones which are, by birth_time. So a thread which was never an outline
-- doesn't have rows, and a new reply comes last.
-- Deliberately apart from notes: a reordering would otherwise put a copy of the
-- parent's body in notes_history. This table doesn't have a history, so
-- notes__as_of(t) shows what replied to what at t, but not in which order.
CREATE TABLE child_orders (
	parent_id       int    PRIMARY KEY REFERENCES notes (id) ON DELETE CASCADE,
	-- Deleted children too, so that undeleting one puts it back in its place
	child_ids       int[]  NOT NULL CHECK (array_position(child_ids, NULL) IS NULL),
	-- For each of child_ids, how many levels are skipped between the parent and it: 1
	-- for a level-3 heading directly under a level-1 one. Kept so that promoting a
	-- heading alone, which leaves its children two levels below it, can be taken back
	-- by demoting it.
	skipped_levels  int[]  NOT NULL CHECK (
		array_position(skipped_levels, NULL) IS NULL AND
		0    <= ALL (skipped_levels)                 AND
		1000 >  ALL (skipped_levels)
	),

	CHECK (cardinality(skipped_levels) = cardinality(child_ids))
);

CREATE TRIGGER child_orders_check_update
	BEFORE UPDATE ON child_orders
	FOR EACH ROW
	WHEN (OLD.parent_id != NEW.parent_id)
	EXECUTE FUNCTION raise_exception('cannot change parent_id');

CREATE TRIGGER child_orders_forbid_truncate
	BEFORE TRUNCATE ON child_orders
	EXECUTE FUNCTION raise_exception('truncate is forbidden');

-- Set the index to use for future CLUSTER operations
ALTER TABLE child_orders CLUSTER ON child_orders_pkey;
```

To read the arrays as rows, use `unnest(child_ids, skipped_levels) WITH ORDINALITY`, and join those to `notes` by both the parent and the id. Siblings are ordered by their place in the array `NULLS LAST`, then `birth_time, id`. The nested layout uses that order too, so that it agrees with the outline; the flat one stays in time order. The nested layout doesn't show skipped levels.

A child which isn't in its parent's array doesn't skip levels. An entry's level is its parent's, plus 1, plus the levels it skips. Among one parent's children, a later one never skips more levels than an earlier one, as it would otherwise be under that one by the rule for parents. If the database ever says so anyway, the outline shows such an entry at the level of the one before it, and logs a warning.

An array for each parent, rather than a position for each note, because the order belongs to the list: a note's position would mean nothing once the note is under another parent, so everything which moves a note would have to reset it. `move_note`, which MOVE and the CLI use, doesn't need to know of `child_orders`. A note which it moves comes last under its new parent, unless it was there before: then it goes back to its old place, if the order wasn't changed in between.

PostgreSQL can't check that an id in the array is a child's, or that it's there only once, so `change_outline` does. pg-ddl advises arrays "only when short and rarely queried"; these are read whole, and mostly short. Tried on the real schema: reordering 1000 siblings took 0.3 ms and added nothing to `notes_history`, and loading the order of 5001 notes took 3 ms.

## Server

`POST /api/outline` takes one command's changes and makes all of them or none:

```ts
/** A child in its parent's list, and how many levels it skips */
type Place = [id: number, skipped_levels: number];

interface OutlineChange {
	/** The note which is the outline's root */
	root_id:  number;
	/** The entry to make, or null. `children` calls it 0, as a child and as a parent. */
	create:   { body: string; format: Format } | null;
	edits:    { id: number; body: string; expected_revision: number }[];
	/** For each note whose children change, or which is to be deleted: all of its children in order, with the deleted ones which the outline doesn't show */
	children: { parent_id: number; before: Place[]; after: Place[] }[];
	delete:   { id: number; expected_revision: number }[];
	/** Deleted entries to bring back */
	restore:  number[];
}
```

- It answers with every note which it changed, and what they refer to, as `/api/notes` does.
- What `after` says becomes the parent's row in `child_orders`. A list which doesn't change isn't written.
- Every id must be in the root's thread. Together, the `before` lists hold the same ids as the `after` lists, each once, except that `after` has 0 for the entry being made. A parent is named once.
- It locks the rows of all the notes which are named, lowest id first, and then reads their children and revisions. If a `before` list or a revision isn't what it reads, it answers 409 and changes nothing. Tried on the real schema: while a parent and its children are locked `FOR UPDATE`, other writers can't add, move, edit, or delete a child. So `move_note` and the others don't need to know about this. If PostgreSQL ends one of two writers because of a deadlock, the server tries that change once more.
- A deleted entry's own children are in `children`, so a reply which the browser hasn't heard of makes the deletion a 409, rather than being left behind.
- It does the parts in this order: restore, create, edits, children, delete, because a deleted note can't be given another parent.
- To undo a change of children, swap `before` and `after`. To undo a creation, move the children back in the same way, but leave the new entry in its parent's lists and name it in `delete`. A deletion is undone by `restore` alone, as a deleted note keeps its place among its siblings.
- All of the new parents are set by one UPDATE, as `notes_check_ancestors_update` runs after the statement and could take a half-made change for a cycle.

## Code

- `schema/child_orders.sql`, loaded by `schema/schema.sql` after `notes.sql`, and its tests.
- `src/lib/outline.ts`: the commands, as functions from the entries in document order, each with its level, skipped ones included, to the new list and an `OutlineChange`, without DOM or Svelte. `nest()` makes the first list, given the notes in their order, except that it doesn't know of skipped levels.
- `src/lib/server/outline.ts`: `change_outline`, and loading an outline: the whole thread, the root's id (`ThreadPage.first` is the oldest note instead), and the ids and parents of the deleted notes which aren't shown.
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

- With fast-check, on any tree: promoting and demoting keep the document order; Alt+← then Alt+→ changes nothing, and neither do Alt+→ then Alt+← or Alt+Shift+→ then Alt+Shift+←; storing an outline and loading it gives the same levels; down, unless it's refused, then up changes nothing; each command then undo changes nothing; `before` and `after` hold the same ids; every parent follows the rule.
- The examples above, one by one.
- `change_outline`: a stale `before`, a stale revision, a reply added under an entry being deleted, a deletion undone after its siblings were reordered, an id from another thread or owner, a deleted entry given another parent, and that nothing is done when one part fails.
- In a browser: `t c` marks the entry and doesn't fold it; `t` and then `n` doesn't select another entry; a request whose answer is lost, then TRY AGAIN; a split which is abandoned; Alt+↓ while typing keeps the focus and the caret; Alt+← on a level-1 entry doesn't go Back; a reload shows the same tree and folds; two tabs which both change the outline.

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
