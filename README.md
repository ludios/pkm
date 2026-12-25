# pkm

A personal knowledge base: notes without titles, written as fast as
tweets, in threads, quoting each other, and found again with a search
that works. It replaces Twitter-as-a-notebook, org-mode, Signal's Note to
Self, and gist comment threads. docs/spec.md says what it's meant to be.

PostgreSQL holds everything (schema/); a SvelteKit server shows it; a CLI
(src/cli/pkm.ts) reads and writes it for people and agents.

## Running it

Needs Node 26 built with OpenSSL 3.2 or later (`node -p process.versions.openssl`),
pnpm 11, and PostgreSQL 18 with the `periods` extension.

	pnpm install
	eval "$(scripts/dev-db.sh)"   # a database in .dev/, with the schema loaded
	echo 'a password' | pnpm -s pkm user-add yourname
	pnpm dev                       # http://localhost:5173, with SESSION_COOKIE_SECURE=0

Import a Twitter archive, as a .zip or the directory it unzips to. A
second import skips the tweets already imported:

	pnpm -s pkm import-twitter ~/twitter-archive.zip

A gist and its comments become a thread; run it again later to add the
comments written since:

	pnpm -s pkm import-gist https://gist.github.com/someone/c5e71df6…

## Using it

- Write in the box at the top; Ctrl+Enter (⌘+Enter) posts. What's typed
  is kept in the browser until the server has it, through reloads too.
- While you write, notes like it appear below the box. ADD TO THREAD
  makes the new note continue that note's thread.
- `/` or Ctrl+K searches: every word must appear, as a substring,
  ignoring case; `"a phrase"` keeps its spaces; `-word` excludes;
  `before:2024`, `after:2024-03`, and `during:2022` limit when. `n` goes
  back to writing. Escape clears the search. `?` shows all the keys.
- REPLY answers a note; QUOTE puts its URL into the box, which shows the
  note inside yours. EDIT, then MOVE, puts a note into another thread or
  takes it out; DELETE leaves its replies where they are.
- A note's time links to its thread, with a box at the end to continue it.
- OUTLINE, at the top of a thread's page, shows the thread as an outline
  to edit in place, each heading a note, with org-mode's keys: Tab folds,
  Alt+arrows promote, demote, and move, Alt+Enter and Ctrl+Enter add a
  heading, Enter edits one, and `t t`, `t d`, and `t c` mark it TODO, DONE,
  or CANCELED. Ctrl+Z undoes. A click on a heading brings up buttons for
  most of that. docs/outline.md has the rest.

## The CLI

	pnpm -s pkm help
	pnpm -s pkm search postgres -mysql --json
	echo 'a note' | pnpm -s pkm add --reply-to 123 --agent claude

src/cli/pkm.ts is executable, so `alias pkm=~/code/system/pkm/src/cli/pkm.ts`
works from anywhere. It connects as the libpq environment says (PGHOST,
PGDATABASE, ...).
With more than one user, say whose notes with --user or PKM_USER. An
agent should set --agent or PKM_AGENT, so its notes say who wrote them.

## Testing

	pnpm lint && pnpm check && pnpm test   # the schema, and the shared code
	pnpm test:e2e                          # the web app in a headless Chrome
	PKM_E2E_BROWSER=firefox pnpm test:e2e  # or Firefox
	PKM_E2E_SERVER=build pnpm test:e2e     # on the server which `pnpm build` made

The end-to-end tests make their own database with pg_tmp and start their
own dev server, so they leave the development database alone.

	node scripts/bench-search.ts           # time searches on a copy of the notes

It copies the notes of the database which the libpq environment names into
a pg_tmp one with the schema as it is in schema/, so a schema change can be
measured before it's applied.

## Deploying

	pnpm build
	PGHOST=... PGDATABASE=pkm PKM_ORIGINS=https://pkm.example.org SESSION_COOKIE_SECURE=1 PORT=3000 node build

- Serve it over HTTPS, e.g. with `tailscale serve 3000`, which also gives
  the iPhone a real certificate. Behind plain HTTP, set
  `PROTOCOL_HEADER=x-forwarded-proto` and have the proxy send `http`:
  adapter-node otherwise assumes HTTPS, so logins fail as cross-site.
  Set `SESSION_COOKIE_SECURE=0` too, as browsers keep a Secure cookie
  only from HTTPS (and localhost).
- SESSION_COOKIE_SECURE=1 marks the session cookie Secure, so that
  browsers send it only over HTTPS; it's required, and must be 0 or 1.
- PKM_ORIGINS lists the origins at which a note's URL means a note here,
  comma-separated; the first is the one QUOTE writes. Note URLs are kept
  in note bodies, so keep old origins in the list after moving.
- Apply schema/extensions.sql as a superuser, then schema/schema.sql.
- A database made before 2026-12-25 lacks child_orders, without which
  threads don't load. Add it, in the development database too:
  `psql -X -1 -v ON_ERROR_STOP=1 -c 'SET search_path TO pkm' -f schema/child_orders.sql`
