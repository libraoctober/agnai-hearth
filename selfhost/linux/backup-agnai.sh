#!/bin/sh
cd -- "$(dirname -- "$0")" || exit 1
. app/check.sh
exec app/node app/server/backup.js
