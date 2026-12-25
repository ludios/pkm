# Handoff

For the next session working on pkm. docs/spec.md is the plan, kept in
step with what was built; README.md says how to run and use it. This is
what else a new session needs: the state, the decisions and who made
them, what's left, and the traps.

## State (2026-10-30)

Built in one session, from the schema which was already here, then
fixed up in a second and a third that night (below):

- Web app (SvelteKit 3, Svelte 5): login; timeline with infinite scroll;
  a composer whose draft survives reloads; search as you type, with
  highlighting and `before:`/`after:`/`during:` dates; thread pages
  (1000 notes around the note at most); inline reply, quote, edit (with
  revision conflicts), move, delete; transclusion two deep, of notes and
  of imported tweets; Quoted by; notes like the one being written, with
  ADD TO THREAD; a `[[` picker; j/k and o/r/q/e keys.
- CLI (src/cli/pkm.ts): add, show, thread, recent, search, quoted-by,
  edit, move, delete, user-add, import-twitter, import-gist; `--json`
  for agents; `--agent` marks what an agent writes.
- The owner's Twitter archive imports whole: 19,302 tweets, 3,367 of them
  threaded, in 1.9 s. A gist's 101 comments import as a thread in 1 s.
- Tests: `pnpm test` (the schema's rules, and the shared code, 110 tests)
  and `pnpm test:e2e` (20 scenarios in headless Chrome, or Firefox with
  PKM_E2E_BROWSER=firefox, on a database and server of their own).
  pglite-eval's run of the schema tests still passes, skipping five
  which PGlite can't run.
- Times on this machine, against the imported tweets: pages 3–31 ms,
  search mostly 0.5–2.5 ms (up to 10 ms for some terms, as spec.md's
  Search says), similar notes 5–20 ms, posting 20–30 ms.

The commits went through the five reviewers in AGENTS.md in four
batches (0b2ebc4..6a81d62, 5a93774..fdfa83a, fdfa83a..fe43dbf,
fe43dbf..7b5c3d2, 7b5c3d2..b227b84), whose output is in
~/.ai-code-reviews/. About 70 findings were fixed, many found by several
reviewers; the fixes after the last batch weren't reviewed again, as
AGENTS.md says. Left as they are, on purpose:

- A search's highlighting uses JavaScript's case folding, which doesn't
  match İ to i, though PostgreSQL's ILIKE, and so the search, does. The
  note is listed, unmarked.
- The `[[` picker's lookups go through /api/notes, which also finds the
  notes they refer to, a few milliseconds per 150 ms pause, and logs them
  as searches.
- Making the FK from parent_id DEFERRABLE, for a future sync which
  copies notes in id order.
- A thread page's draft is named by the thread's first note; if that
  changes from another tab, the draft is left under the old name.
- dda1d1b and 89f60fa each hold two changes which should have been
  separate commits.

Tried in Chrome 156 and Firefox 159, headless, on Linux. Not on a real
iPhone: Chrome's emulation shows the layout at 440 px, but not iOS
Safari's keyboard or its visual viewport.

### The second session

It used the app in a headless Chrome against its own copy of the
imports, asked Fable and Astra what mattered most, and fixed what they
and it found, in writing, searching, and coming back to a page:

- The composer takes the next note while one is on its way. Typing
  straight on after Ctrl+Enter used to drop keystrokes, as the box was
  read-only until the server answered. Now posting empties the box at
  once, and the note waits in `pkm-draft:<key>~posting` until the server
  has it. A note which fails comes back ahead of what was typed since,
  as does one left on its way by a reload. Reply and edit boxes are
  still read-only, as they close once posted.
- The focus stays in the box after Post: a click on Post brings it
  there, from the search box too; a tap leaves it where it was, so as
  not to raise a keyboard which was put away (untried on an iPhone).
- Text typed before hydration is kept, ahead of the saved draft. The
  composer has autocomplete=off, so browsers put nothing back on reload.
- Back, or a reload, of the timeline or a search comes back to the note
  at the top of the view: the pages above it load again, 200 notes at a
  time, and it goes where it was. At the top, it stays at the top, to
  show what's new. A wheel, touch, key, or click stops it. The snapshot
  keeps only the note's place, as the notes may have changed.
- The thread page scrolls to its note after SvelteKit's scrolling, not
  before, so a link to another note of the thread shows it; and not on
  Back, a reload, a delete, or a goto to the page it's on.
- Search: the box is filled in the server's HTML. Escape leaves a search
  still on its way, staying on the page it began from, and that page
  stays in the history.
- move_draft keeps a draft where it was if storage is full.

Its commits, 42257db..97329d7, went through the five reviewers as one
batch (~/.ai-code-reviews/*/598cd58..97329d7), which found about two
dozen problems, many by several reviewers; the fixes, de72ec0..9f7e5df,
weren't reviewed again. Left as they are, on purpose:

- Ctrl+Enter while a note is on its way does nothing, and the text stays
  in the box. Posting it once the first arrives could take a half-typed
  note after it along with it (Fable).
- A note on its way when the page was reloaded comes back into the box
  even if the server got it, so posting it again duplicates it. An
  idempotency key would fix this (What's next).
- A composer which left its page while posting puts a note which failed
  back only the next time its draft is shown, and nothing shows the
  error. If a thread's first note was deleted or moved meanwhile, the
  note stays under the old `~posting` key, which no page shows.
- If storage is full when a thread's draft moves to its new first note,
  it stays under the old name, and the box empties.

### The third session

It took up What's next 9, Fable's simplifications, and asked Fable and
Astra about the rest:

- REPLY and EDIT say `· DRAFT` when a reply or an edit was left unsent
  on that note in this browser. drafts.ts keeps the set of keys which
  have drafts (`saved_drafts`), read after hydration and kept up with
  other tabs, and again after the back-forward cache. EDIT goes on with
  the newest edit draft from the revision it began at, so if the note
  changed since, saving it meets the usual conflict; before, such a
  draft was never shown again. A draft which is back to the text it
  began with isn't kept.
- Reply counts come from the server: merge() replaces a listed note
  with the copy an answer brings, when it's of the revision listed, and
  the answers bring every parent whose count changed (a move's has the
  parent it left; DELETE answers `{ parent_id, related }`). move_note and
  delete_note say which parent they found, under the row's lock.
- The clock starts once, from the root layout.
- e2e: a browser context per test. About one run in five, every test
  from "searches as you type" on had timed out (see Traps).

Its commits, 4ce2761..010c435, went through the five reviewers as two
batches (~/.ai-code-reviews/*/ac74009..6eab464 and 6eab464..010c435);
the fixes, 4f447be..3614fad, weren't reviewed again. Left as they are,
on purpose:

- Each Note derives its markers from the whole set of draft keys, so
  adding or removing any key re-derives them all; a few milliseconds on
  a thread page of 1000 notes.
- merge() looks through every listed note for each answer or page; at
  5000 notes deep, also a few milliseconds.
- A copy of the revision listed may still be an older one, from an
  answer which another overtook, so a count can be off until a reload.
- The clock's `now` isn't refreshed when a page comes back from the
  back-forward cache or the computer wakes, until its next tick, up to a
  minute later. It was so before.

### Revisions

Another session showed what notes_history had kept all along: EDITED in
a note's meta line links to `/n/<id>/revisions`, and `pkm revisions ID`
lists them, a deleted note's too. The owner chose each revision's text
marked with the words added and removed since the one before, with
RENDERED a click away, on a page of its own. src/lib/diff.ts finds the
changes with jsdiff and a tokenizer of its own, for words in any
script, in the page's load only: its diff gives up after 250 ms, so the
browser could find otherwise.

Its commits, 609dd76..39cff08, went through the five reviewers as one
batch (~/.ai-code-reviews/*/7e1fc35..39cff08); the fixes, 306e303..
172d1e1 but for 348b994, weren't reviewed again. Left as they are, on
purpose:

- The page sends every revision, each body with its changes, so a note
  edited thousands of times makes a heavy page. Paging would fix that.
- The page is a 404 for a deleted note, which no page links to.
- A rendered revision embeds the notes it refers to as they are now.
- The note and its revisions are read in two queries, so an edit in
  between can show newer text in the link back than in the list.
- EDITED shows for a note past revision 1 even if its earlier revisions
  were replaced in the transaction which made them, so weren't kept.
- The API's 404 for a malformed id now says "No such note", as the
  pages' does, not "no such note".

### The outline

On 2026-12-25, a session built docs/outline.md, which it had written with
the owner two days earlier: `/n/<id>?thread=outline` shows a thread as an
outline to edit in place, with org-mode's keys. That file has the design,
the reasons, the traps, and what's for later. The page's flat and nested
threads moved to Thread.svelte.

It needs the table `child_orders`; README's Deploying has the command
which adds it to a database made before that. Threads don't load without
it, in any layout.

Tried in headless Chrome and Firefox, and in Chrome's emulation of a
phone. Not tried: a browser with a window, which could keep Alt+← or
Alt+→ for itself, and a real iPhone. Left as they are, on purpose:

- When the server's answer is lost, an edit or a move isn't made twice,
  as the outline is compared with what it should have become. There's
  still no idempotency key (What's next 7).
- Drafts of several new headings come back joined into one, where the
  last of them was.
- A new heading which is being typed in one tab comes up in another tab
  which opens the same outline, as the two share the browser's drafts.
  If both leave it, it can be there twice.
- If another tab moves the root under another note while a new heading is
  being typed, its draft stays under the old root's name, which no page
  shows then.
- A reply which quotes the page's note is listed under Quoted by too.
  Deleting it there leaves it in the outline until a reload; a command on
  it is refused, and loads the outline again.
- An undo of a deletion, or a reply added elsewhere at the same moment,
  can take an outline past 5000 entries. It then shows as a flat thread.
- A heading of a level beyond a thousand or so makes some commands slow.
- If the root is deleted, a heading can't be added at level 1, nor under
  one which has nothing under it yet. The box under the flat thread
  still adds notes.
- ADD TO THREAD replies to the root as it was when its suggestions were
  loaded, even if that was deleted since.
- After ADD TO THREAD by the keyboard, the focus is lost.

## Decisions, and who made them

The owner chose, on 2026-10-30:

- PostgreSQL on the server as the only truth, not PGlite in the browser.
  pglite-eval/ stays as the record of why; it's out of the root's lint.
- Threads as `notes.parent_id`: a tree, movable, shown flat by time.
- `notes.agent`, per revision, for notes which agents write.
- `tweets`: each imported tweet's archive JSON beside its note, per owner.
- Import all of the tweets ("make sure they can all import").
- On 2026-10-31, `gists` and `gist_comments`, like `tweets`: each
  imported gist's and comment's API JSON beside its note, so that the
  note links back to it and a later import knows a comment by its id.
- On 2026-10-31, `notes_body_trgm_index` (pg_trgm) for searches, similar
  notes, and quoted-by; statements planned for their own values
  (`plan_cache_mode`), without which a one-word search doesn't use it;
  and scripts/bench-search.ts, which measured both.
- On 2026-12-25, a note added to a thread, by the box under it or by ADD
  TO THREAD, replies to the thread's root, not to its newest note: with
  the replies nested, each note added used to be a step further in.
  Likewise, an imported gist's comments reply to the gist's note. Older
  threads stay as they were.
- On 2026-12-23 and 25, what docs/outline.md lists at its top: each
  heading is a note, `child_orders` keeps the order, and so on.

The owner then went to sleep, asking for defaults, or what Fable and
Astra (consulted at the start) agreed on. So, all revisable:

- A TypeScript CLI on PostgreSQL directly, with the server's own queries
  (Fable; Astra preferred HTTP, for auth and conflicts). It starts in
  50 ms, so Rust would buy nothing.
- Posting isn't optimistic: a note is listed once the server answers.
  No outbox. A post whose answer is lost after the server committed it
  is posted again if retried; an idempotency key would prevent that,
  but needs a column.
- New notes are markdown with GitHub-comment line breaks; links only for
  URLs with a scheme (fuzzy linking made links of foo.ts and README.md).
- Search is substrings, all must match, newest first; full-text search
  would find words.
- Similar notes by substring overlap of the draft's longest words, not
  full-text search, which needed an index to be fast and ranks without IDF.
- Retweets became notes; deleted tweets didn't; a reply to someone
  else's tweet starts with that tweet's URL.
- SvelteKit 3 and adapter-node 6, the current majors; the other projects
  use Kit 2. Kit 3's `#lib` is a package.json import, which plain node
  resolves too, so the CLI shares src/lib/server.

What Fable and Astra agreed on in the second session:

- The main composers empty at once on posting, keeping the note aside
  until the server has it, and put it back if it fails. Astra first
  wanted the box left editable, with the posted text taken off its front
  on success; it took Fable's point that a fix to that text in flight
  would defeat the match. The reviewers then found keeping the note at
  the front of the draft fragile, so it got a key of its own.
- A click on Post keeps or brings the focus to the box, by preventing
  the button's mousedown.
- Back restores a place by one note's time and offset, loading the
  pages to it again, rather than by keeping the notes in the snapshot,
  which would be stale and large. Search results too.

What Fable and Astra agreed on in the third session:

- Unsent drafts shown on their notes as `· DRAFT`, from a set of keys
  kept in drafts.ts, and edits resumed from the revision they began at.
- Reply counts taken from the server's copies throughout, with the
  server sending every parent whose count changed, rather than only
  where that was already so.

## What's next, roughly by value

1. Use it on the iPhone, installed to the Home Screen, over HTTPS
   (`tailscale serve`): the composer with the keyboard up, the sticky
   header, and the tap targets.
2. Deploy it for real: a PostgreSQL with `periods`, the schema, a user,
   and the imports (README, Deploying).
3. Attachments: the archive's data/tweets_media/ files are named
   `<tweet id>-<media key>.<ext>`, and `tweets.tweet` says which note
   each belongs to; bodies now link pbs.twimg.com, which may not last.
4. Full-text search as a second mode, for words rather than substrings.
5. The agenda (date_mentions is in the schema, unused) and viewings
   (also unused); the advisers suggested waiting on both.
6. An outbox for posting offline, if posting from the phone fails often.
7. An idempotency key for posts: a column such as a uuid, unique per
   owner, which the composer sends with each note, so that a post whose
   answer was lost, or which was on its way at a reload, can be sent
   again safely. Astra wanted it now; Fable said it needs the owner. It's
   DDL, so read ludios/pg-ddl first, and ask.
8. Astra's other suggestions, which change choices made earlier, so are
   the owner's: on an edit conflict, show the current text and ask for
   an explicit Replace, rather than letting a second Ctrl+Enter win; a
   way to jump to the thread page's composer with the mouse, as `n` does
   from the keyboard; and drafts owned by one tab, as two tabs now share
   "new" and the last keystroke wins.
9. A page listing every draft in this browser, with its note and a way
   to discard it. Astra wanted it along with the `· DRAFT` markers; Fable
   said later, on the same set of keys, if orphans ever hurt. It would
   reach the drafts which no page shows: those of a deleted note, a
   thread's whose first note moved, and `~posting` ones left under them.

## Traps

- adapter-node 6 assumes HTTPS. Over plain HTTP, logins fail as
  cross-site, unless PROTOCOL_HEADER says otherwise (README).
- The server needs SESSION_COOKIE_SECURE: 0 over plain HTTP, which
  `pnpm dev` sets unless it's set already. Without it, `node build`
  refuses to start, and a bare `vite dev` answers each request with a 500.
- `eval "$(scripts/dev-db.sh)"` sets PGHOST, PGUSER, and PGDATABASE for
  the dev database in .dev/; its user is `notegone`, password
  `dev-password`, with the tweets and the example gist imported. A dev
  server on it, on :5173, is left running for the owner to try; leave
  it, and try things on a database and port of your own.
- Vite evaluates hooks.server.ts again after each change; LogTape's
  configure there needs `reset: true`.
- A route file may export only what SvelteKit expects; helpers go in #lib.
- A hook rejects commands which contain the owner's full name. Their old
  Twitter screen name contains it, so keep it out of tests and commands.
- PGlite's clock ticks in milliseconds, so quick edits there keep no
  history for the earlier revision; pglite-eval skips that test.
- Headless Chrome and Firefox match (hover: none), and no fine pointer,
  so code which asks those whether it's on a computer acts as on a phone
  in the e2e tests.
- In puppeteer, a request held by interception which outlives a reload
  keeps waitForNetworkIdle from settling; and Chrome still sends it if
  it's let go after the reload. tests/e2e's HeldRequests holds and lets
  go of requests.
- page.goto to the URL already shown acts as a reload, so SvelteKit
  restores the page's snapshot and scroll position.
- Puppeteer can lose track of a request which a navigation cut off, as
  the composer's lookup of similar notes, 700 ms after a draft is shown;
  the page then counts it in flight for good, and each
  page.waitForNetworkIdle() on it times out (on Firefox, each goto and
  reload with networkidle0 too). Hence a browser context per test.
  Within a test, wait for a response or the DOM, not the network, after
  a navigation which may cut one off.
- A search timed in psql, with its terms written into the SQL, is
  planned for them. The app's statements are prepared, and PostgreSQL
  planned one once for any terms after five runs, until connect() set
  plan_cache_mode. Time the app's own functions: scripts/bench-search.ts.
