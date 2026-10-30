<!-- Model-output: Claude Opus 5.5 -->

# Handoff

For the next session working on pkm. docs/spec.md is the plan, kept in
step with what was built; README.md says how to run and use it. This is
what else a new session needs: the state, the decisions and who made
them, what's left, and the traps.

## State (2026-10-30)

Built in one session, from the schema which was already here:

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
- Tests: `pnpm test` (the schema's rules, and the shared code, 92 tests)
  and `pnpm test:e2e` (8 scenarios in headless Chrome, or Firefox with
  PKM_E2E_BROWSER=firefox, on a database and server of their own). pglite-eval's run of the schema tests still
  passes, skipping three which PGlite can't run.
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
  The main composers empty at once, to take the next note meanwhile,
  and their draft keeps the note until the server has it (Fable and
  Astra agreed on this later that night). No outbox. A post whose answer
  is lost after the server committed it is posted again if retried; an
  idempotency key would prevent that, but needs a column.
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

## Traps

- adapter-node 6 assumes HTTPS. Over plain HTTP, logins fail as
  cross-site, unless PROTOCOL_HEADER says otherwise (README).
- `eval "$(scripts/dev-db.sh)"` sets PGHOST, PGUSER, and PGDATABASE for
  the dev database in .dev/; its user is `notegone`, password
  `dev-password`, with the tweets and the example gist imported.
- Vite evaluates hooks.server.ts again after each change; LogTape's
  configure there needs `reset: true`.
- A route file may export only what SvelteKit expects; helpers go in #lib.
- A hook rejects commands which contain the owner's full name. Their old
  Twitter screen name contains it, so keep it out of tests and commands.
- PGlite's clock ticks in milliseconds, so quick edits there keep no
  history for the earlier revision; pglite-eval skips that test.
