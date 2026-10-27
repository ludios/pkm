#!/usr/bin/env bash
# Model-output: Claude Opus 5.5
#
# Build vendor/pglite.wasm, a PGlite backend which can load the periods
# extension, and vendor/periods.tar.gz, the extension itself.
#
# The npm pglite.wasm only exports the backend functions which its bundled
# extensions call, and periods calls six others, so the stock build fails to
# load periods.so with "bad export type for 'timestamptz_timestamp'". This
# repeats the npm package's build of postgres-pglite with periods as one more
# bundled extension, so the backend also exports what periods calls. It
# exports a superset of the stock backend's symbols, so it runs with the npm
# package's JS, pglite.data, and extension tarballs.
#
# Needs docker and about 3 GB in $PGLITE_BUILD_DIR; took 4 minutes on 32 cores.

set -euo pipefail

# The postgres-pglite commit in @electric-sql/pglite 0.5.11 and 0.5.12
postgres_pglite_commit=29b6424aa312ec3556247db069939006dd27f878
periods_commit=9fc951566d321b85ef11c284c378edd4509d0f3f

here=$(cd "$(dirname "$0")" && pwd)
work=${PGLITE_BUILD_DIR:-/tmp/pglite-eval-build}
src=$work/postgres-pglite
stock_wasm=$here/node_modules/@electric-sql/pglite/dist/pglite.wasm

# Print what a .wasm file imports or exports, one per line, sorted
#   $1: imports or exports
#   $2: the .wasm file
wasm_symbols() {
	node -e '
		const fs = require("node:fs");
		const mod = new WebAssembly.Module(fs.readFileSync(process.argv[2]));
		for (const { module, name } of WebAssembly.Module[process.argv[1]](mod)) {
			console.log(module === undefined ? name : `${module} ${name}`);
		}
	' "$1" "$2" | sort -u
}

# Check out one commit of a repository into a new directory, without its history
check_out() {
	local url=$1 commit=$2 dir=$3
	git init --quiet "$dir"
	git -C "$dir" fetch --quiet --depth 1 "$url" "$commit"
	git -C "$dir" checkout --quiet FETCH_HEAD
}

if [[ ! -f $stock_wasm ]]; then
	echo "missing $stock_wasm; run pnpm install first" >&2
	exit 1
fi

rm -rf "$src"
mkdir -p "$work"
check_out https://github.com/electric-sql/postgres-pglite.git "$postgres_pglite_commit" "$src"
git -C "$src" submodule update --quiet --init --depth 1 --jobs 8

ext=$src/pglite/other_extensions
check_out https://github.com/ludios/periods.git "$periods_commit" "$ext/periods"
sed -i 's|^prefix ?= /pglite$|SUBDIRS += periods\n&|' "$ext/Makefile"
grep -qx 'SUBDIRS += periods' "$ext/Makefile"

(cd "$src" && PGLITE_VERSION=0.5.11+periods bash ./build-with-docker.sh)

# The new backend must export everything which the npm package's extensions
# might call, and import nothing which the npm package's JS might not provide
for kind in imports exports; do
	wasm_symbols $kind "$stock_wasm" > "$work/stock.$kind"
	wasm_symbols $kind "$src/dist/bin/pglite.wasm" > "$work/new.$kind"
done
lacking=$(comm -23 "$work/stock.exports" "$work/new.exports")
if [[ -n $lacking ]]; then
	echo "the new pglite.wasm lacks these exports of the stock one: $lacking" >&2
	exit 1
fi
extra=$(comm -13 "$work/stock.imports" "$work/new.imports")
if [[ -n $extra ]]; then
	echo "the new pglite.wasm has these imports which the stock one lacks: $extra" >&2
	exit 1
fi

mkdir -p "$here/vendor"
cp "$src/dist/bin/pglite.wasm" "$src/dist/extensions/other/periods.tar.gz" "$here/vendor/"
ls -l "$here/vendor"
