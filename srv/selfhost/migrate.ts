import { spawn, spawnSync } from 'child_process'
import * as fs from 'fs'
import * as net from 'net'
import * as path from 'path'
import { Database, decode } from '../db/sqlite'
import { DATA, DB_FILE, canConnect, wait } from './lib'

const isWindows = process.platform === 'win32'

/**
 * Test versions before the first release stored everything in MongoDB. Copies it to the new database.
 * The old files are only read, and are never deleted.
 */
export async function migrateFromMongo() {
  const folder = path.join(DATA, 'database')
  if (fs.existsSync(DB_FILE) || !fs.existsSync(path.join(folder, 'WiredTiger'))) return

  console.log('Moving your characters and chats to the new database (only needed once)...')
  const program = findMongo()
  if (!program && !isWindows) {
    throw new Error(
      `Your data was made by an older version, and can only be converted on Windows.\n` +
        `Start this version there once and copy its "data" folder again, or remove this "data" folder ` +
        `and restore a backup.`
    )
  }
  if (!program) {
    throw new Error(
      `Your data was made by an older version, but the database program it used is missing.\n` +
        `Copy the complete "data" folder of the old version, including "data${path.sep}mongodb", and try again.`
    )
  }

  const port = await getFreePort()
  const log = path.join(DATA, 'database.log')
  const args = ['--dbpath', folder, '--port', `${port}`, '--bind_ip', '127.0.0.1', '--logpath', log]
  const child = spawn(program, args, { stdio: 'ignore', windowsHide: true })
  let exited = false
  child.once('exit', () => (exited = true))
  child.once('error', () => (exited = true))

  // A large database may need to be repaired first if it was not closed properly
  for (let i = 0; i < 600 && !(await canConnect(port)); i++) {
    if (exited) {
      throw new Error(
        `The old database did not start. Close the old version of Agnai if it is still open, ` +
          `and try again. Details: ${log}`
      )
    }
    await wait(500)
  }

  const { MongoClient, BSON } = await import('mongodb')
  const client = new MongoClient(`mongodb://127.0.0.1:${port}`)

  // Renamed once it is complete, so that a failure never leaves half of the data behind
  const temp = `${DB_FILE}.tmp`
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(temp + suffix, { force: true })
  const target = new Database(temp)

  try {
    await client.connect()
    const source = client.db('agnai')
    for (const { name } of await source.listCollections({}, { nameOnly: true }).toArray()) {
      if (name.startsWith('system.')) continue

      const collection = target.raw(name)
      let batch: any[] = []
      let count = 0
      const save = () => {
        target.transaction(() => collection.load(batch))
        count += batch.length
        batch = []
      }

      for await (const doc of source.collection(name).find()) {
        batch.push(decode(BSON.EJSON.stringify(doc)))
        if (batch.length >= 500) save()
      }
      save()

      const expected = await source.collection(name).countDocuments()
      if (collection.count() !== expected) {
        throw new Error(`Only ${collection.count()} of ${expected} items of "${name}" were copied.`)
      }
      if (count) console.log(`  ${name}: ${count}`)
    }
    target.close()
    fs.renameSync(temp, DB_FILE)
  } finally {
    // The connection drops during a shutdown, which is reported as an error
    await client
      .db('admin')
      .command({ shutdown: 1 })
      .catch(() => {})
    await client.close().catch(() => {})
    for (let i = 0; i < 80 && !exited; i++) await wait(250)
    if (!exited) child.kill()
  }

  const unused = [folder, path.join(DATA, 'mongodb')].filter((name) => fs.existsSync(name))
  console.log(
    `Done. Once you have checked that everything is there, you can delete what the old version used:\n` +
      unused.map((name) => `  ${name}\n`).join('')
  )
}

function findMongo() {
  if (process.env.MONGOD) return process.env.MONGOD
  if (!isWindows) {
    const which = spawnSync('which', ['mongod'], { encoding: 'utf8' })
    return which.status === 0 ? which.stdout.trim() : undefined
  }

  const programs = process.env.ProgramFiles || 'C:\\Program Files'
  return (
    findFile(path.join(DATA, 'mongodb'), 'mongod.exe') ||
    findFile(path.join(programs, 'MongoDB', 'Server'), 'mongod.exe')
  )
}

function findFile(folder: string, name: string, depth = 4): string | undefined {
  if (depth < 0 || !fs.existsSync(folder)) return
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const full = path.join(folder, entry.name)
    if (entry.isFile() && entry.name === name) return full
    if (!entry.isDirectory()) continue
    const match = findFile(full, name, depth - 1)
    if (match) return match
  }
}

function getFreePort() {
  return new Promise<number>((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo
      server.close(() => resolve(port))
    })
  })
}
