<!-- Model-output: Claude Opus 5.5 -->

# pglite-eval

Can [PGlite](https://pglite.dev), PostgreSQL compiled to WebAssembly, hold
the pkm schema in a browser, so notes can be read and edited offline? This
package runs the repository's tests on it and times it in Node, Chrome, and
Firefox.

## Running

	pnpm install            # here, and at the repository root for check and test:pkm
	pnpm build:wasm         # needs docker; writes vendor/
	pnpm test:pkm           # the repository's tests/, on PGlite
	pnpm bench:node [notes]
	pnpm bench:browser [notes]  # needs google-chrome and firefox in $PATH

## Running the pages by hand

	pnpm build:web
	pnpm serve              # serves dist/ at http://localhost:8000

To run them on another machine, such as one with Windows, copy dist/ and
src/ there; `node src/serve.ts` needs only Node 22.18 or later. Then, in
each browser:

- http://localhost:8000/opfs.html?files=100 times OPFS operations per file.
- http://localhost:8000/?db=idb://pkm makes a database of 5,000 notes on
  the first visit. For a return visit, open it again in a new tab, or after
  restarting the browser; a reload would fetch everything again, since
  Firefox ignores `immutable` over plain HTTP. `?db=opfs-ahp://pkm` does
  the same with OPFS. Name another database, such as `idb://pkm2`, to start
  over.

## Why build PGlite

The npm package's backend, `pglite.wasm`, exports only the PostgreSQL
functions which its bundled extensions call. `periods` calls six more
(`convert_tuples_by_name`, `GetCurrentTransactionStartTimestamp`,
`GetOuterUserId`, `GetSQLCurrentDate`, `SPI_getnspname`,
`timestamptz_timestamp`), so loading it fails with
`bad export type for 'timestamptz_timestamp': undefined`. `build-pglite.sh`
repeats the package's own build with `periods` as one more bundled
extension; the resulting backend exports a superset of the stock one's
symbols, so it runs with the npm package's JS and data. Adding those six
names to postgres-pglite's `pglite/static/included.pglite.exports` would let
the stock build load `periods`.

## Results

2026-10-27: PGlite 0.5.12 with `periods`, and a client's database, which
leaves out sessions and `pgcrypto`; Node 26, and Chrome 156 and Firefox 158
headless, on 32-core Linux with btrfs; 5,000 notes of about 1 KB, served
from localhost.

- 19 of the 20 tests in tests/ pass, on the server's database. The other
  commits on one connection while another's transaction is open, which
  PGlite's one backend can't do.
- A first visit downloads 4.1 MB with brotli: the backend 2.7 MB, its data
  1.1 MB, and the rest 0.4 MB, which would take about 1.6 s at 20 Mbit/s. A
  return visit downloads only index.html.
- The database takes 65 MB of OPFS, or 13 to 25 MB of IndexedDB, which
  compresses. Even an empty one is 40 MB: 23 MB of catalogs for three
  databases and a 16 MB WAL segment. 600 of its 1,027 files belong to
  `template0` and `template1`, which PGlite doesn't use.

Milliseconds:

| | Chrome IndexedDB | Chrome OPFS | Firefox IndexedDB | Firefox OPFS |
|---|--:|--:|--:|--:|
| first visit, until the database is ready | 1,500 | 1,500 | 1,300 | 51,000 |
| return visit, until the database is ready | 410 | 260 | 540 | 23,000 |
| edit a note, in its own transaction | 37 | 4.8 | 61 | 5.1 |
| read the newest 50 notes | 14 | 0.7 | 7 | 1 |
| ILIKE over all the notes | 43 | 31 | 32 | 28 |

In Node, with the database in memory, an edit takes 0.3 ms, reading the
newest 50 notes 0.6 ms, and starting from a 7.1 MB dump of the database
0.3 s.

- With IndexedDB, PGlite copies the changed files there after every query,
  which adds 6 to 13 ms to a read and 32 to 56 ms to a write, compared with
  OPFS in the same browser.
- With OPFS, PGlite opens a sync access handle on every file when it starts,
  because PostgreSQL's file calls are synchronous and opening one isn't:
  the database's 1,030 or so, and spare ones, 1,000 for a new database and
  100 after. For every file created, opened, closed, or deleted, Firefox
  commits a transaction to its SQLite database of OPFS metadata, in
  rollback journal mode, at three fsyncs each ([bug 2072928]). That's
  about 9,000 fsyncs for a new database and 3,400 to reopen it, which took
  5 to 7 ms each here, on btrfs, with PGlite asking for them all at once.
  With the browser's profile on tmpfs, where fsync is free, Firefox takes
  1.6 s for a first visit and 0.33 s for a return visit.
- `relaxedDurability`, which returns results without waiting for that copy,
  loses data in PGlite 0.5.11 and 0.5.12: `close()` doesn't wait for it,
  so with IndexedDB a database closed just after a write reopens without
  it. With OPFS, an `INSERT … RETURNING` returned no row, in Firefox on
  every run and in Chrome on one of three, and the database reopened with
  the pkm schema but without some of its tables.

### On Windows

The same day, by hand, on a Windows PC whose CPU ran the schema and the
queries about 3 times slower than the Linux machine. `opfs.html?files=100`,
in milliseconds per file:

| | Firefox 159, Windows | Chrome 156, Windows | Firefox 158, Linux | Chrome 156, Linux |
|---|--:|--:|--:|--:|
| create a file (all at once) | 3 | 0.62 | 15 | 0.05 |
| open a sync access handle (all at once) | 7.5 | 2.2 | 28 | 0.06 |
| write 8 KB and flush | 0.97 | 1.1 | 4.7 | 3.5 |
| close | 5.4 | 0.47 | 28 | 0.17 |
| open a sync access handle (one at a time) | 3.7 | 2.8 | 14 | 0.22 |
| close, with no writes since opening | 3 | 0.47 | 14 | 0.14 |
| delete (one at a time) | 6.9 | 0.82 | 29 | 0.1 |

A transaction to Firefox's OPFS metadata cost about 3 ms there: SQLite
flushes no directory on Windows, so it's two flushes, at about 1 ms each.
Chrome took 2 to 3 ms to open each sync access handle, so even it would
take seconds to open PGlite's files there.

PGlite in Firefox took 15.6 s for a first visit with OPFS, and closing the
database 5.7 s. With IndexedDB, it took 3.1 s for a first visit and 1.4 s
for a return visit; an edit took 140 ms and reading the newest 50 notes
18 ms.

[bug 2072928]: https://bugzilla.mozilla.org/show_bug.cgi?id=2072928
