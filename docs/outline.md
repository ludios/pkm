# Outline

A third way to show a thread, beside flat and nested: as an outline which is edited in place, with the tree operations of org-mode and, where a browser allows them, its keys.

This is the spec of the MVP, built on 2026-12-25, and kept in step with it. It's written from the Org manual's sections on [visibility cycling](https://orgmode.org/manual/Global-and-local-cycling.html), [motion](https://orgmode.org/manual/Motion.html), and [structure editing](https://orgmode.org/manual/Structure-Editing.html), and from org.el and org-cycle.el where the manual is vague.

The owner chose, on 2026-12-23:

- Each heading is a note, and `notes.parent_id` is the tree.
- Alt+←/→ changes the level of the heading alone, as in Org, and reparents whatever that calls for. Alt+← and then Alt+→ gives back the same outline, as in Org, which is why skipped levels are stored.
- A heading is either selected, when single letters are commands, or being edited.
- The order of a note's children is kept in a table of its own. On 2026-12-25: as one ordered list for each parent, in arrays, not as a position for each note.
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

`/n/<id>?thread=outline` shows the whole thread which the note is in, with that note selected and everything it's nested under opened. Back, Forward, and a reload select the entry which was selected instead. The page links to all three: FLAT, NESTED, OUTLINE. It does so for a thread of one note too, as that's how an outline begins: post a note, open it, choose OUTLINE.

The outline replaces the box which continues the thread. "Quoted by" stays, and QUOTE there puts the URL into the entry being edited, or else into a new one, the root's last child.

Elsewhere, a note added to the thread, by the box under it or by ADD TO THREAD, replies to the root. So in the outline it's the last heading of level 1, rather than under whichever heading was written last. If the root is deleted, it replies to the note nearest to it which isn't.

A thread of more than 5000 notes isn't shown as an outline, and the page says so. At that size an outline refuses to make another heading. With 5000 entries, the page loads in about half a second, a keystroke in the text takes about 20 ms, and a move about 130 ms, in headless Chrome.

## Selected or editing

While the outline has the focus, one entry is **selected**, or several siblings are. Single letters are then commands, like Org's speed keys. Enter, or `e`, or a click on the selected heading, starts **editing** it: the entry becomes a textarea with its whole body, heading and text, whether or not the text was folded. Enter in it makes a new line, as in Org. The other entries stay rendered.

While the `[[` list of notes is open in the textarea, the keys which it uses (↑ ↓ Enter Tab Escape) are the list's.

Escape cancels a `t` which waits for its second key (see TODO states). Otherwise, it goes one step out: from editing to selected, from several selected to one, and from one to leaving the outline, after which Tab moves the focus as on any page.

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
- When keys come faster than about every 3 ms, as a script can send them, Chrome doesn't run timers in between, so ↑ and ↓ don't leave the textarea until a pause. A key held down repeats more slowly than that.
- `?` lists these keys too, first of all on an outline's page.

## Levels and parents

Promoting and demoting never change the document order, only levels. One rule then gives every parent, as it does in an org file:

> An entry's parent is the nearest entry above it which has a lower level.

As in Org, an entry can be more than one level below its parent, such as a level-3 heading directly under a level-1 one. It's shown at its own level, and the levels which are skipped are stored with it. So an outline behaves as the same headings would in an org file. In particular, Alt+← and then Alt+→, or the other way around, gives back the same outline, unless the first of them is refused. (Checked with every command on every outline of up to 6 entries and 5 levels.)

**Demoting** X, which follows its sibling S and has a child C:

	before        Alt+→ on X      Alt+Shift+→ on X
	S             S               S
	X               X               X
	  C             C                 C
	Y             Y               Y

**Promoting** X, which has a child C. Y comes after X and is now deeper than X, so it becomes X's child, as in Org:

	before        Alt+← on X      Alt+Shift+← on X
	P             P               P
	  X           X               X
	    C             C             C
	  Y             Y               Y
	Q             Q               Q

- After Alt+←, C and Y are both children of X, but C is two levels below it. Alt+→ on X then makes C its only child again, and Y is P's.
- After Alt+Shift+←, Alt+Shift+→ takes Y along under X, as in Org. Undo gives Y back to P.
- An entry can be demoted even if there's nothing above it to go under, as in Org. Its parent stays the same, and it skips one more level. A command which would make any entry skip more than 999 levels is refused.
- Alt+← and Alt+→ on an entry whose children are folded away are refused, as in Org: "Hidden subtree: open it with Tab, or use Alt+Shift+← or Alt+Shift+→".
- If X was folded, it opens to CHILDREN when it takes in Y, so that Y doesn't disappear. That can happen with Alt+← too, when only X's text was folded away.
- An entry at level 1 can't be promoted, as it would leave the outline.

**Moving** up or down swaps the subtree with its previous or next sibling's subtree. If it doesn't have one there at its own level, that's refused, as in Org: "Can't move past a higher heading or the end".

The root can be edited, folded, and given a TODO state, but it can't be moved, promoted, demoted, or deleted here. An edit or a TODO key on a deleted root is refused, as on any deleted note.

A refused command changes nothing and says why, in a line at the bottom of the window. A deleted note can still be in the outline, shown as DELETED with its replies below it. The database doesn't let a deleted note change, so a command which would give it another parent is refused, and so is editing, marking, promoting, or demoting it. So is putting an entry under it, as REPLY and MOVE refuse that too; only undo does it. Once nothing below it is left which isn't deleted, it's no longer shown.

A demoted entry always stays visible: if its new parent was folded, that opens.

## Several at once

Shift+↑ and Shift+↓ extend the selection to siblings of the selected entry, each with its subtree. This is what repeating `C-c @` does in Org. The other end stays where the selection began, so the opposite key takes the last one off again. The selection doesn't go past the parent, or on to another level.

Moving swaps the whole run with the sibling before or after it. Promote and demote, with or without Shift, take the subtrees along. The TODO keys mark each selected entry, but not the entries below them. Shift+→ and Shift+← give all of them the state which the topmost one gets. Delete deletes all of them. Selecting with a click, or any key which moves without Shift, goes back to one entry.

## New headings

- **Ctrl+Enter, `i`**: after the subtree, at the same level. On the root: as its last child, at the level of the one before it, or at level 1 if there isn't one.
- **Alt+Enter**: right after the entry in document order, at the same level. While editing, what follows the caret goes into the new entry. With the caret at the very start, the new entry goes above instead, except on the root, where that's refused.
	- By the rule for parents, the entry's visible children then belong to the new entry, as in Org. If they're folded away, the new entry goes after the subtree instead, also as in Org.
	- On the root: as its first child, at the level of the one which was first, or at level 1 if there wasn't one.
	- When the entry is selected and not being edited, it's as if the caret were at its end.
- A split drops the blanks and blank lines around the caret, but not the indentation of the line which the new entry begins with.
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

The state is the first word of the heading, in capitals, as in Org: `TODO`, `DONE`, or `CANCELED`, followed by a space or the end of the line. In a `#` heading, it comes after the `#`s, as in `# TODO Plan the trip`. So it can be typed, searched for, and seen in the timeline and by the CLI, and changing it is an ordinary edit which makes a revision.

If the heading can't be split from the text (see Words), or is only a note's URL, which shows that note, the keys put the word on a line of its own above, with a blank line after it, so that the rest is rendered as before. The outline then shows the word and the rest's `excerpt()` as the heading. Removing the state removes the blank line too.

`t` and then a second key sets the state, as `C-c C-t` does in Org when the states are given the letters t, d, and c. Whatever the state was before, that's one change, and one revision; or none, if the entry has that state already.

- After `t`, the line at the bottom of the window shows the choices, each with its key: `t` TODO, `d` DONE, `c` CANCELED, Space none. They're buttons too. The TODO button under the heading does the same as `t`, but the choices then take the place of the buttons there, as an iPhone's keyboard would cover the bottom of the window. So every state is two taps away on a phone.
- The wait for the second key doesn't time out. It ends without a change when the outline loses the focus, when something else is clicked, or when the outline stops taking commands or is loaded again.
- Any other key ends it too. A key with Ctrl, Alt, or ⌘, or Tab, then does what it usually does, and any other key does nothing else. So Ctrl+C after `t` copies, and doesn't mark the entry CANCELED.
- The repeats of a key which is held down, whether the first or the second, are ignored.
- If a deleted entry is among the selected ones, `t` itself is refused, and there's no wait.

Shift+→ goes through: unmarked, TODO, DONE, CANCELED, unmarked. Shift+← goes the other way.

A note can't be empty, so an entry which has nothing but the word keeps it when any of these would remove it, and the outline says so.

While editing, the TODO button's choices change the word in the textarea.

TODO is shown in the accent color. DONE and CANCELED are muted, with their headings.

## Saving

- Every keystroke is saved as a draft in localStorage, as elsewhere in pkm, under the same key: `edit:<id>@<the revision it began from>`. A new entry's draft is kept with its place and what it was split from, so that a reload while it's being typed brings all of that back; if the place is gone, the entry comes back as the root's last child. If several were left, as by several tabs, their texts come back in one entry.
- An entry is saved when it's left: by Escape, by selecting or editing another entry, by making a new one, or when the focus goes elsewhere in the page. Switching to another window or tab isn't leaving. If the text didn't change, nothing is sent.
- An entry with a draft which was left earlier is marked DRAFT. If editing begins with one, the entry says so and offers DISCARD. If the note has changed since that draft began, leaving the entry doesn't save it: the entry also shows the note's current text, and offers REPLACE. Tab then goes to the two buttons rather than folding. If ↑ or ↓ only passed through an entry with a draft, the draft stays one, and isn't saved to the note.
- Every command shows its result at once and goes into a queue, from which one request is sent at a time. A command is turned into a request only when its turn comes, as it may need the id of an entry which an earlier one made, or the revision which an earlier edit led to. Undo steps get their ids and revisions in the same way.
- If an answer doesn't come within 15 seconds, the outline stops taking commands, says so, and offers TRY AGAIN, which first loads the outline. If its entries are still as before the request, it's sent again; if they're already as the request would make them, along with the texts which it wrote, the queue goes on after it; otherwise it counts as refused. So if another tab made the same heading in the same place meanwhile, that's taken for this one's.
- If the server refuses a request, because the outline changed elsewhere or for any other reason, the outline is loaded again and says why. The rest of the queue and the undo steps are dropped. What was typed stays as a draft.
- Following a link in pkm, or `o`, waits until the queue is empty, as the page which it leads to may show what was changed. If the server refuses a change meanwhile, the outline stays, to say so. Other ways of leaving, such as Back, don't wait, and the queue goes on in the background. If the server hasn't answered, leaving asks first, and so does closing the page before the queue is empty, where the browser allows it. An iPhone may close a page without asking, and then the last moves can be lost, but not text.
- An entry can't be saved empty. Emptying one and leaving it brings its old text back, and says to use Delete.

## Undo

Ctrl+Z undoes the last command: a move, promotion, demotion, new heading, deletion, TODO change, or saved edit. The last 100 commands on this page can be undone. Undoing an edit makes another revision.

While editing, Ctrl+Z is the browser's own undo of typing, unless the last thing done was a command which changed the tree, which it then undoes.

Deleting up to 10 entries doesn't ask first, because it can be undone. Deleting more does, because the undo steps are only on this page, and nothing else in pkm brings a deleted note back. It says how many entries it deleted, with UNDO beside that. Notes in the subtree which were deleted before aren't counted, and undo doesn't bring them back. If nothing would be left of the outline, which can happen only below a deleted root, it always asks, says that this can't be undone, and then goes to the timeline. The next sibling is then selected, or else the previous one, or the parent. If the page's own note was deleted, the URL becomes the root's, as a reload would otherwise leave the outline.

## Touch and mouse

A tap or click on a heading selects it, and another one edits it. A link in a heading still opens.

Under the selected heading is a row of buttons: ← → ↑ ↓ TODO NEW DELETE UNDO. The arrows promote, demote, and move the whole subtree, and NEW makes a heading after the subtree. They're the same with a mouse. They stay while editing, and a press on one doesn't take the focus from the textarea.

On a computer, they show only after a click, until the next key which is for the outline and not for the text. Otherwise the row would push the entries below it down and up again with each ↓.

## Storage

`child_orders`, in [schema/child_orders.sql](../schema/child_orders.sql), has a row for each note whose children an outline put in order: their ids, in order, and for each, how many levels it skips.

One function puts a thread's notes in order, given the notes and the thread's rows of `child_orders`. The server uses it to load and to check an outline, and the nested layout uses it too, so that they agree. In a thread of more than 1000 notes, of which the nested layout shows a part, it orders only that part, so notes whose parent isn't in it stay in time order. The nested layout doesn't show skipped levels, and the flat one stays in time order.

An entry's level is its parent's, plus 1, plus the levels it skips, which are none for a child which isn't in the list.

An ordered list for each parent, rather than a position for each note, because the order belongs to the list: a note's position would mean nothing once the note is under another parent, so everything which moves a note would have to reset it. `move_note`, which MOVE and the CLI use, doesn't need to know of `child_orders`. A note which it moves comes after the children which are in its new parent's list, and by `birth_time` among the rest. If it was in that list before, and the list hasn't been written since, it goes back to its old place and level.

pg-ddl advises arrays "only when short and rarely queried"; these are read whole, and mostly short.

## Server

`GET /api/outline?note=<id>` answers with the outline which the note is in, read in one REPEATABLE READ transaction, so that its order and its notes belong together: the entries in document order, each with its level and whether it's deleted; the notes of those which aren't; and what those refer to.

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
	/** For each note whose list of children changes: the children which the outline shows, in order */
	children: { parent_id: number; parent_deleted: boolean; before: Place[]; after: Place[] }[];
	delete:   { id: number; expected_revision: number }[];
	/** Deleted entries to bring back */
	restore:  number[];
}
```

- It first locks the rows of all the notes which are named, lowest id first. Then it loads the outline, and answers 409 if a `before` list, a `parent_deleted`, or a revision isn't what it finds, or a note isn't in the outline. It answers 409, too, if one of the schema's triggers refuses the change.
- It then makes the changes, loads the outline again, and if an `after` list isn't what it finds, rolls back and answers 409. So a deletion is refused if someone has added a reply below it which the browser hasn't heard of, because the deleted entry would still be shown.
- It does the parts in this order: restore, create, edits, children, delete, because a deleted note can't be given another parent.
- For `children`, it first sets the parents, by one UPDATE of only the notes whose parent changes. `notes_check_ancestors_update` runs after the statement and could take a half-made change for a cycle, and a deleted note can't be updated at all. Then each `after` list replaces its parent's row in `child_orders`, or deletes it if the list is empty. The new entry's id takes the place of 0.
- To undo or redo a command, swap `before` with `after` and `delete` with `restore`, and put the old text back. To undo a creation, delete the new entry.
- It answers with the new entry's id; every note which it created, edited, moved, or brought back, but not those which it deleted; and what they refer to, as `/api/notes` does.
- Other writers can't add, move, edit, or delete a child while its parent and it are locked, so `move_note` and the others don't need to know about this. A reply which waited for the lock can end up under a note which was just deleted, as can happen today; it's then shown under DELETED. If PostgreSQL ends one of two writers because of a deadlock, the server tries that change once more.

This was tried on the real schema, with about 500 random commands on small outlines with deleted entries in them: each one led to the same outline in the database as in the browser, and so did undoing and redoing all of them. Loading an outline of 5001 entries took 19 ms. Moving one of 5000 siblings took 135 ms, most of it for locking and loading them all.

## Code

- `schema/child_orders.sql`, loaded by `schema/schema.sql` after `notes.sql`, and its tests.
- `src/lib/outline.ts`: the commands, as functions from the entries in document order, each with its level, skipped ones included, to the new list and an `OutlineChange`, without DOM or Svelte; and the function which puts a thread's notes in order (see Storage), with each one's level.
- `src/lib/folding.ts`: what Tab and Shift+Tab hide and show, and which rows are left.
- `src/lib/heading.ts`: splitting a body into its TODO state, heading, and text, and changing the state.
- `src/lib/server/outline.ts`: `get_outline` and `change_outline`.
- `src/lib/client/outline.svelte.ts`: `Outline`, a class with the selection, the entry being edited, what is folded, the drafts, and the undo steps. It knows nothing of the DOM, so its tests run it against a fake server, and against the real one with a real database.
- `src/lib/client/outline_queue.svelte.ts`: the queue of requests, which also finds out what became of one whose answer was lost.
- `src/lib/client/outline_keys.ts`: which key does what.
- `src/lib/components/Outline.svelte` and `OutlineEntry.svelte`: a flat keyed list of the visible entries, indented by level, with ARIA's `tree` roles. `aria-level` is the depth in the tree, without skipped levels.
- `src/lib/components/TextBox.svelte`: the textarea with the `[[` picker, which the composers share.
- `+layout.svelte` ignores a key which something on the page has already handled (`event.defaultPrevented`).
- The line at the bottom of the window has `role="status"`, so that screen readers read it out.

Svelte is fast enough: in a trial with 10,000 rows of plain text in Chrome, a move took 6–17 ms and a keystroke 2 ms.

## Traps

- Space scrolls the page, and presses a button which has the focus; Firefox does that when the key is released. So `t Space` must do neither, and a click on a button in the row under a heading must leave the focus in the outline.
- Svelte moves a row with `insertBefore`, which takes the focus from a textarea inside it. In the trial, moving the edited row down lost the focus, and moving it up didn't. So focus the textarea again after a move, and don't take that blur for leaving the entry.
- On an iPhone, Done on the keyboard blurs the textarea while the window keeps the focus, and does count as leaving.
- Still to check by hand, in Chrome and Firefox with a window: that the page gets Alt+←, Alt+→, and Ctrl+Enter. In headless ones, it does. Firefox's source doesn't reserve Alt+←; Chrome's wasn't checked. On a desktop where Alt+Shift switches the keyboard layout, use `L` and `R`.

## Tests

- With fast-check, on any outline with skipped levels and deleted entries: promoting and demoting keep the document order; every parent follows the rule; undoing any command gives back the same outline. Without deleted entries, and unless the first is refused: Alt+← then Alt+→ changes nothing, and neither do Alt+→ then Alt+←, Alt+Shift+→ then Alt+Shift+←, or down then up.
- `child_orders`: a repeated id, an id which isn't a child's, levels which go up, arrays of different lengths.
- Reading an order: a note which was moved away; moved away and back; a reply which isn't in the list.
- The examples above, one by one.
- `change_outline`: a stale `before`, a stale revision, a reply added under an entry being deleted, a deletion undone after its siblings were reordered in another tab, an id from another thread or owner, a deleted entry given another parent, and that nothing is done when one part fails.
- In a browser: `t c`, with the `c` held down, makes one revision and doesn't fold the entry; `t` and then `n` doesn't select another entry; a request whose answer is lost, then TRY AGAIN; a split which is abandoned; Alt+↓ while typing keeps the focus and the caret; Alt+← on a level-1 entry doesn't go Back; a reload shows the same tree and folds; two tabs which both change the outline.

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
