#!/usr/bin/env bash
# Model-output: Claude Opus 5.5
#
# Start a PostgreSQL for development, kept in .dev/ and listening only on a
# Unix socket there, and load the schema the first time. Prints the libpq
# environment to use it with, for `eval "$(scripts/dev-db.sh)"`.
#
# To start over: pg_ctl -D .dev/pgdata stop; rm -r .dev

set -euo pipefail
cd "$(dirname "$0")/.."
dev=$PWD/.dev
data=$dev/pgdata
mkdir -p "$dev"

fresh=
if [ ! -d "$data" ]; then
	initdb -D "$data" -U postgres --auth=trust --encoding=UTF8 --locale=C.UTF-8 > "$dev/initdb.log"
	fresh=1
fi
if ! pg_ctl -D "$data" status > /dev/null; then
	pg_ctl -D "$data" -l "$dev/postgres.log" -o "-k $dev -c listen_addresses=''" -w start > /dev/null
fi
if [ -n "$fresh" ]; then
	createdb -h "$dev" -U postgres pkm
	(cd schema && psql -X -q -h "$dev" -U postgres -d pkm -v ON_ERROR_STOP=1 -f extensions.sql -f schema.sql > /dev/null)
fi
echo "export PGHOST=$dev PGUSER=postgres PGDATABASE=pkm"
