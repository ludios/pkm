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

2026-10-27: PGlite 0.5.11 with `periods`; Node 26, and Chrome 156 and
Firefox 158 headless, on 32-core Linux; 5,000 notes of about 1 KB, served
from localhost.

- 19 of the 20 tests in tests/ pass. The other commits on one connection
  while another's transaction is open, which PGlite's one backend can't do.
- A first visit downloads 5.2 MB with brotli: the backend 2.7 MB, its data
  1.1 MB, `pgcrypto` 1.2 MB (it bundles OpenSSL), and the rest 0.4 MB,
  which would take about 2 s at 20 Mbit/s. A return visit downloads only
  index.html.
- The database takes 65 MB of OPFS, or 16 to 25 MB of IndexedDB, which
  compresses. Even an empty one is 40 MB: 23 MB of catalogs for three
  databases and a 16 MB WAL segment.

Milliseconds:

| | Chrome IndexedDB | Chrome OPFS | Firefox IndexedDB | Firefox OPFS |
|---|--:|--:|--:|--:|
| first visit, until the database is ready | 1,500 | 1,700 | 1,400 | 51,000 |
| return visit, until the database is ready | 420 | 280 | 590 | 17,000 |
| edit a note, in its own transaction | 35 | 5.3 | 68 | 5.7 |
| read the newest 50 notes | 14 | 0.6 | 6 | 1 |
| ILIKE over all the notes | 44 | 31 | 33 | 28 |

In Node, with the database in memory, an edit takes 0.3 ms, reading the
newest 50 notes 0.6 ms, and starting from a 7.1 MB dump of the database
0.3 s.

- With IndexedDB, PGlite copies the changed files there after every query,
  which costs reads 5 to 13 ms and writes 35 to 70 ms.
- With OPFS, PGlite keeps a sync access handle open on each of 1,000
  pooled files, and Firefox takes about 17 ms to open or close each.
- `relaxedDurability`, which returns results without waiting for that copy,
  loses data in PGlite 0.5.11 and 0.5.12: `close()` doesn't wait for it,
  so with IndexedDB a database closed just after a write reopens without
  it. With OPFS in Firefox, an `INSERT … RETURNING` returned no row, and the
  database reopened with the pkm schema but without some of its tables.
