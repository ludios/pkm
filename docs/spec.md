# pkm: spec

A personal knowledge base which replaces Twitter (as a notebook), org-mode,
Signal's Note to Self, and long GitHub-gist comment threads used as work
logs. One owner per deployment for now; the schema allows more.

## What matters most

1. **Writing a note is instant.** No title, no fields. Type, press
   Ctrl/Cmd+Enter (or tap Post), keep typing the next one. Text in a
   composer is never lost: every keystroke is saved to localStorage.
   Posting empties the box at once, and the focus stays in it, so the
   next note can be typed while the server takes the last (about 20 ms
   on a LAN); the note being posted is kept aside in the browser until
   the server has it. A post which fails comes back into the box, ahead
   of what was typed since, with the error, as does one which was on its
   way when the page was left, as by a reload. A reply or an edit keeps
   its text, read-only, until the server answers, as its box then
   closes.
2. **Threads.** Any note can be replied to; a thread is a note and all its
   replies, shown flat in time order like a gist's comments. Adding to an
   old thread is the normal case: find it, then write at its end.
3. **Old threads come to you.** While a note is being written, the
   notes most like it appear under the composer; one click makes the new
   note continue that note's thread.
4. **Search that works.** Every term is a case-insensitive substring which
   must appear; newest first. Programmers search for identifiers, paths,
   flags, and URL fragments, so no stemming or tokenizing by default.
5. **Transclusion.** A note's URL in another note shows the note there, as
   a quote tweet does. A URL of an imported tweet does too.
6. **Humans and agents both use a CLI**, which shares the server's code.
7. **Outlines.** Any thread can be edited as an outline, with org-mode's
   keys for its tree: folding, promoting, moving, and TODO states. Its
   spec is docs/outline.md.

Delayed: attachments and images, previews of URLs, the agenda
(date_mentions), recording viewings, and rendering `html`-format notes.

## Architecture

- PostgreSQL on the server is the only truth (schema/). The browser keeps
  only drafts and unsent notes. PGlite was evaluated in pglite-eval/ and
  set aside: slow to open in Firefox, slow edits with IndexedDB, 40 MB
  minimum, and nothing to sync three devices; iOS Safari may also evict
  script-written storage after 7 days without a visit.
- SvelteKit with adapter-node, server-rendered pages, then client-side
  updates through JSON endpoints under /api.
- src/lib/server/ holds the queries, shared with the CLI, so it uses
  relative imports only (no `$lib`, no `$env`), and runs under plain
  `node` with type stripping.
- The CLI (src/cli/pkm.ts) talks to PostgreSQL directly with the same
  functions. It starts and answers in about 50 ms.
- Configuration is the libpq environment (PGHOST, PGDATABASE, ...), which
  postgres.js reads, plus PKM_ORIGINS (see Transclusion) and
  SESSION_COOKIE_SECURE (1 or 0: whether the session cookie is Secure).
- cookied (the master branch of github:ludios/cookied, at the commit
  which pnpm-lock.yaml pins; any `pnpm update` moves it, as it moves
  postgres.js) logs users in and out, finds the session of each request,
  and hashes the password which `user-add` is given. It keeps them in
  schema/users.sql and schema/sessions.sql, which follow cookied's own
  schema files, but in `pkm`, and with an index on sessions.user_id that
  cookied's sessions.sql lacks. It is handed the app's pool.
  tests/sessions.test.ts runs cookied's session queries on pkm's tables;
  the e2e tests log in and out through cookied, on the app's pool.
- A login gets a 503 with Retry-After when cookied refuses to check its
  password, because cookied is already checking, and keeping waiting, as
  many passwords as it will.
- cookied computes argon2 with node:crypto, which needs a Node.js built
  with OpenSSL 3.2 or later. On a Node.js without that, importing
  cookied's password module throws, so the server doesn't start, and the
  CLI's user-add fails; the CLI's other commands don't import it.
- postgres.js 4 comes from the prime branch of ludios/postgres, at the
  commit which pnpm-lock.yaml pins. Any `pnpm update` moves it to the head
  of that branch, unless the update leaves it out with `'!postgres'`.
  prime builds its dist/ with tsc in a `prepare` script, which
  `allowBuilds` in pnpm-workspace.yaml allows for every commit of
  ludios/postgres; to run it, pnpm also downloads prime's
  devDependencies.
- pnpm resolves cookied and postgres.js to tarballs from
  codeload.github.com only when pnpm's HEAD request for the repository's
  page on github.com succeeds. When that request fails, as it does while
  github.com answers 504, `pnpm update` rewrites the dependency in
  package.json and pnpm-lock.yaml as a `git+https` clone, without an
  integrity hash. Discard that, and then either update again later, or
  edit pnpm-lock.yaml by hand while codeload.github.com still works:
  replace each occurrence of the old commit's full hash with the new
  commit's full hash; under `packages:`, set the package's `version` to
  the one in the new commit's package.json, and set its `integrity` to
  `sha512-` followed by the output of
  `curl -sf https://codeload.github.com/OWNER/REPO/tar.gz/COMMIT | openssl dgst -sha512 -binary | base64 -w0`.
  `pnpm install --frozen-lockfile` then checks the tarball against that
  integrity, but it does not notice when the lockfile leaves out one of
  the package's dependencies: it installs the package without that
  dependency, and the package's import of it fails, unless pkm itself
  also depends on it. So compare the package's `dependencies` and
  `peerDependencies` in the lockfile with the ones in the new commit's
  package.json.

## Model

- `notes`: id, owner_id, birth_time, parent_id, revision, format, body,
  agent, delete_time; system-versioned with `periods`.
- A thread: the root (parent_id NULL) and its descendants, found with a
  recursive query. A note can move between threads. Deleting a note sets
  its delete_time and keeps its row, so its replies still reply to it.
  Only a thread shows a deleted note, where it was, while a note below it
  isn't deleted; everything else treats it as missing.
- `child_orders`: the order of a note's replies, and the levels they
  skip, once an outline has set them (docs/outline.md).
- `agent`: the agent which wrote the revision; NULL for the owner. The
  CLI sets it from `--agent` or PKM_AGENT. Every edit sets it.
- `tweets`: each imported tweet's archive JSON beside its note.

## Formats

- New notes are `markdown`: CommonMark plus GitHub's tables and
  strikethrough, raw HTML escaped, bare URLs linked, and a single newline
  is a line break, as in GitHub comments.
- Imported tweets are `text`: newlines kept, URLs linked.
- `html` is rendered as escaped text until something needs it.

## Transclusion

- A note's URL is `<origin>/n/<id>`. PKM_ORIGINS lists the origins whose
  note URLs are recognized, comma-separated; the first is the one which
  links are made with. The request's own origin is always recognized.
- A URL of a tweet (twitter.com or x.com, any screen name) which was
  imported resolves to its note through `tweets`.
- A reference on a line of its own (in markdown, outside lists, quotes,
  and emphasis), or at the end of a `text` note as Twitter puts a quote
  tweet, is shown as an embedded note. Elsewhere it's a link. A URL in
  code stays code.
- QUOTE on a note puts its URL into the composer used last. In any
  composer, `[[` and a few characters list the notes a search finds;
  picking one replaces them with its URL, on a line of its own if the
  `[[` began one.
- Embeds nest two deep; deeper ones, and cycles, become links. A missing
  or deleted note shows as unavailable.
- "Quoted by" on a note's page is a regex search for its URL, or its
  tweet's, checked against the origins.

## Search

- Query: words separated by spaces, all of which must appear, each as a
  case-insensitive substring; `"quoted phrase"` keeps spaces; a leading
  `-` excludes. `before:2024`, `after:2024-03`, `during:2024-03-15` limit
  when, in UTC: before the period began, after it ended, or within it.
  Results newest first, paged by (birth_time, id).
- ILIKE, by pg_trgm's GIN index of the bodies' trigrams, which also
  serves similar notes' ILIKE and quoted-by's regexes. A term with no
  trigrams, such as `go` or `"->"`, reads the notes without the index,
  newest first; a word shorter than three letters or digits has some
  only beside something else in the term, as in `"(go)"`. Statements are planned for their own
  values, as a cached plan for any term reads the notes for a rare one.
- Over 19K notes (scripts/bench-search.ts): most searches 0.5–2.5 ms;
  5–10 ms for a term with no trigrams, such as `"->"`, or one which the
  planner takes for commoner than it is and reads the newest notes for,
  as `rust` in the copy though not in .dev/; similar notes 5–20 ms;
  quoted-by under 1 ms.
- The search box is always visible; `/` or Ctrl/Cmd+K focuses it. It
  filters the timeline in place, as you type. The query is in the URL
  (`/?q=`), so Back and reload work. Escape clears it.
- Matches are highlighted in the rendered notes.

## Screens

- `/`: composer, then the timeline (newest first, infinite scroll). Back
  to it, or to a search, or a reload, shows the note which was at the
  top of the view where it was, with the notes above it loaded afresh;
  or the top, if it was there, with whatever was written since. A reply
  shows a one-line excerpt of what it replies to. Under the composer,
  once typing pauses: up to three notes with the most of the draft's
  longest uncommon words (substrings, at least two of them); ADD TO
  THREAD makes the new note reply to the root of that note's thread.
  Coming back to the tab after 30 s reloads the timeline, unless the
  owner is typing or has scrolled down.
- `/n/<id>`: the note's whole thread, flat in time order, with the note
  highlighted and scrolled to, except by Back, Forward, or a reload,
  which keep the page where it was; a reply to neither the thread's root
  nor the note above it says which note it replies to. A deleted note
  shows as DELETED in its place, with its replies still under it; the
  page of a deleted note with nothing below it goes to the nearest note
  above it which the thread still shows. A thread of more than 1000
  notes shows the 1000 around the note, with links to the 1000 before
  and after, and to its oldest and newest. At the bottom, a composer
  whose notes reply to the thread's root, with one draft per thread; if
  the root is deleted, they reply to the note nearest to it which isn't,
  and so do those of ADD TO THREAD. Below the thread: notes which quote
  this one. Links above the thread choose how it's shown. With
  `?thread=nest`, each reply is indented under the note it replies to
  instead, in the order which an outline gave to that note's replies.
  With `?thread=outline`, the thread is an outline, edited in place,
  which takes the place of the composer too (docs/outline.md).
- `/n/<id>/revisions`: the note's revisions, newest first, each with its
  time and agent, and its text marked with the words added and removed
  since the one before; unchanged lines more than two from a change are
  left out. RENDERED shows a revision as the note looked then, embedding
  the notes it refers to as they are now.
- `/login`, `/logout`.

Each note: its body; a meta line with its time (a link to its page),
agent, if any, EDITED (a link to its revisions) if it was, and for an
imported note, ORIG, a link to the tweet, gist, or gist's comment it
came from; actions REPLY, QUOTE, EDIT, and DELETE, which asks first;
EDIT also offers MOVE. REPLY opens a composer under the note. QUOTE
inserts the note's URL into the composer which was last used, or the
main one. REPLY and EDIT say `· DRAFT` when one was left unsent there,
in this browser. EDIT goes on with such a draft from the revision it
began at, so if the note changed since, saving says so before it
replaces that.

## Keys

| key | does |
|---|---|
| `/`, Ctrl/Cmd+K | focus search |
| `n` | focus the composer |
| Ctrl/Cmd+Enter | post, or save an edit |
| Escape | leave the composer, cancel an edit, clear search |
| `j`, `k`; ↓ from search | select the next or previous note |
| `o` or Enter, `r`, `q`, `e` | open, reply to, quote, or edit the selected note |
| `?` | show or hide a list of these keys; the others do nothing while it shows |

An outline has keys of its own, which are in docs/outline.md.

## iPhone

- Text in inputs is at least 16 px, so Safari doesn't zoom on focus.
- `viewport-fit=cover`, safe-area padding, `dvh` units.
- Actions are always visible (no hover-only controls).
- A Home Screen install has its own cookies, so it needs its own login.

## CLI

`node src/cli/pkm.ts <command>`; `--json` prints JSON (JSON Lines for
lists) for agents.

- `add [--reply-to ID]` — body from arguments or stdin
- `show ID`, `thread ID` (with where deleted notes were), `recent`,
  `search QUERY`
- `revisions ID` — every revision of a note, even a deleted one
- `edit ID [--if-revision N]` — body from stdin
- `move ID --to PARENT | --detach`, `delete ID`
- `user-add USERNAME` — password from stdin
- `import-twitter ARCHIVE` — a Twitter archive .zip, or its data/ directory
- `import-gist GIST` — a gist as a thread; again later for new comments

`--user` or PKM_USER picks the owner when there's more than one user.

## Twitter import

- Imports data/tweets.js oldest first, in one transaction, skipping
  tweets already in `tweets`. Retweets too.
- Body: `full_text` with t.co links replaced by their expanded URLs, photo
  links by the images' URLs, and HTML entities decoded. Format `text`.
- A reply to one's own tweet gets parent_id; a reply to someone else's
  starts with a link to the tweet it replies to.
- Deleted tweets (data/deleted-tweets.js) are left out.

## Deployment

- adapter-node (6) takes requests to be HTTPS unless PROTOCOL_HEADER says
  otherwise, and SvelteKit (3) rejects a form POST whose Origin differs,
  so serve it behind HTTPS, e.g. `tailscale serve`.
