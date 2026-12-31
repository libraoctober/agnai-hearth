#!/bin/sh
if [ ! -d "$1" ]; then
  echo "To restore a backup, close Agnai and run: ./restore-agnai.sh backups/<date>"
  exit 1
fi
backup=$(cd -- "$1" && pwd) || exit 1
cd -- "$(dirname -- "$0")" || exit 1
. app/check.sh
exec app/node app/server/backup.js restore "$backup"
