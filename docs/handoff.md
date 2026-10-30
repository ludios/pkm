<!-- Model-output: Claude Opus 5.5 -->

# Handoff

For the next session working on pkm. docs/spec.md is the plan, kept in
step with what was built; README.md says how to run and use it. This is
what else a new session needs: the state, the decisions and who made
them, what's left, and the traps.

## State (2026-10-30)

Built in one session, from the schema which was already here, then
fixed up in a second that night (below):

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
- Tests: `pnpm test` (the schema's rules, and the shared code, 97 tests)
  and `pnpm test:e2e` (19 scenarios in headless Chrome, or Firefox with
  PKM_E2E_BROWSER=firefox, on a database and server of their own).
  pglite-eval's run of the schema tests still passes, skipping three
  which PGlite can't run.
- Times on this machine, against the imported tweets: pages 3–31 ms,
  search 10–15 ms, similar notes about 75 ms, posting 20–30 ms.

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
- import-gist knows a comment by its time to the second, among all of
  the owner's notes but tweets'. A comment on another gist in the same
  second would hide it; a table of imported comments would fix that.
  Its lookup scans notes_history, which has no index on birth_time.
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

## Decisions, and who made them

The owner chose, on 2026-10-30:

- PostgreSQL on the server as the only truth, not PGlite in the browser.
  pglite-eval/ stays as the record of why; it's out of the root's lint.
- Threads as `notes.parent_id`: a tree, movable, shown flat by time.
- `notes.agent`, per revision, for notes which agents write.
- `tweets`: each imported tweet's archive JSON beside its note, per owner.
- Import all of the tweets ("make sure they can all import").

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
- Search is substrings, all must match, newest first, without an index
  (20 ms over 20K notes; pg_trgm made it 6 ms in a test).
- Similar notes by substring overlap of the draft's longest words, not
  full-text search, which needed an index to be fast and ranks without IDF.
- Retweets became notes; deleted tweets didn't; a reply to someone
  else's tweet starts with that tweet's URL.
- A gist's thread is found again by its first note's time and URL, and
  its comments by their times, without a table of imported gists.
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

## What's next, roughly by value

1. Use it on the iPhone, installed to the Home Screen, over HTTPS
   (`tailscale serve`): the composer with the keyboard up, the sticky
   header, and the tap targets.
2. Deploy it for real: a PostgreSQL with `periods`, the schema, a user,
   and the imports (README, Deploying).
3. Attachments: the archive's data/tweets_media/ files are named
   `<tweet id>-<media key>.<ext>`, and `tweets.tweet` says which note
   each belongs to; bodies now link pbs.twimg.com, which may not last.
4. pg_trgm, if search slows as notes grow; full-text search as a second
   mode, for words rather than substrings.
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
9. Simplifications, from Fable: NoteStore's reply-count bookkeeping in
   add, update, and remove (src/lib/client/store.svelte.ts) could mostly
   go if merge() refreshed the notes listed from `related`, provided the
   server always sends a new note's parent there. And nothing shows that
   a note has an unsent reply or edit draft, so abandoned ones linger.

## Traps

- adapter-node 6 assumes HTTPS. Over plain HTTP, logins fail as
  cross-site, unless PROTOCOL_HEADER says otherwise (README).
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
