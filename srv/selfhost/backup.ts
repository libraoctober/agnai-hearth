/**
 * backup                     Save everything to backups/<date>
 * backup restore <folder>    Replace everything with a backup
 *
 * Every collection is saved as a readable JSON file, next to a copy of all images.
 * Backups made by versions that used MongoDB have the same format.
 */
import * as fs from 'fs'
import * as path from 'path'
import { Database, decode, encode } from '../db/sqlite'
import { ASSETS, BACKUPS, DATA, DB_FILE, loadSettings } from './lib'

try {
  main(process.argv[2], process.argv[3])
} catch (ex: any) {
  console.error(`\n${ex?.message || ex}\n`)
  process.exitCode = 1
}

function main(action?: string, source?: string) {
  if (action && action !== 'restore') throw new Error(`Unknown action: ${action}`)

  if (!fs.existsSync(DB_FILE) && fs.existsSync(path.join(DATA, 'database', 'WiredTiger'))) {
    throw new Error('Your data was made by an older version. Start Agnai once before using this.')
  }

  loadSettings()
  const db = new Database(DB_FILE)
  try {
    if (action === 'restore') restore(db, source)
    else console.log(`Backup saved to ${backup(db)}`)
  } finally {
    db.close()
  }
}

function backup(db: Database, suffix = '') {
  const date = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')
  const folder = path.join(BACKUPS, date + suffix)
  fs.mkdirSync(path.join(folder, 'database'), { recursive: true })

  for (const name of db.names()) {
    // Written one by one: All messages together can exceed the maximum size of a string
    const file = fs.openSync(path.join(folder, 'database', `${name}.json`), 'w')
    let count = 0
    fs.writeSync(file, '[')
    for (const doc of db.raw(name).each()) {
      fs.writeSync(file, `${count++ ? ',' : ''}\n${encode(doc)}`)
    }
    fs.writeSync(file, '\n]\n')
    fs.closeSync(file)
    if (count) console.log(`${name}: ${count}`)
  }

  fs.cpSync(ASSETS, path.join(folder, 'images'), {
    recursive: true,
    filter: (file) => path.basename(file) !== '.thumbs',
  })
  return folder
}

function restore(db: Database, from?: string) {
  const folder = from && path.resolve(from)
  const files =
    folder && fs.existsSync(path.join(folder, 'database'))
      ? fs.readdirSync(path.join(folder, 'database')).filter((f) => f.endsWith('.json'))
      : []
  if (!folder || !files.length) throw new Error('Provide the folder of a backup to restore.')

  // Read everything first, so that a damaged backup never replaces working data
  const collections = files.map((file) => ({
    name: file.slice(0, -5),
    docs: parse(path.join(folder, 'database', file)),
  }))

  console.log(`Your current data was saved to ${backup(db, '-before-restore')}\n`)

  const targets = collections.map(({ name }) => db.raw(name))
  const existing = db.names().map((name) => db.raw(name))
  db.transaction(() => {
    for (const collection of existing) collection.clear()
    collections.forEach(({ docs }, i) => targets[i].load(docs))
  })
  for (const { name, docs } of collections) {
    if (docs.length) console.log(`${name}: ${docs.length}`)
  }

  if (fs.existsSync(path.join(folder, 'images'))) {
    fs.cpSync(path.join(folder, 'images'), ASSETS, { recursive: true })
  }
  console.log('Restored. Restart Agnai if it is running.')
}

/** Incomplete files are refused, for example when the disk was full during the backup */
function parse(file: string): any[] {
  const lines = fs
    .readFileSync(file)
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trim()
    .split(/\r?\n/)

  if (lines[0] !== '[' || lines[lines.length - 1] !== ']') {
    throw new Error(`The backup is damaged, nothing was changed: ${file}`)
  }
  return lines.slice(1, -1).map((line) => decode(line.replace(/,\s*$/, '')))
}
