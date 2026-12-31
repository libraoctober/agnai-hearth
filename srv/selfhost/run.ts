import * as fs from 'fs'
import * as path from 'path'
import { ASSETS, DATA, DB_FILE, canConnect, lanAddresses, loadSettings, wait } from './lib'
import { migrateFromMongo } from './migrate'

// Warnings about old code inside dependencies mean nothing to the person who runs this
process.noDeprecation = true

async function main() {
  const settings = loadSettings()

  if (await canConnect(settings.port)) {
    throw new Error(`Port ${settings.port} is in use. Is Agnai already open in another window?`)
  }

  await migrateFromMongo()
  const isNew = !fs.existsSync(DB_FILE)

  Object.assign(process.env, {
    NODE_ENV: 'production',
    PORT: `${settings.port}`,
    DB_FILE,
    ASSET_FOLDER: ASSETS,
    SAVE_IMAGES: '1',
    INITIAL_USER: settings.username,
    INITIAL_PASSWORD: settings.password,
    JWT_SECRET: settings.secret,
    JSON_SIZE_LIMIT: '100',
    IMAGE_SIZE_LIMIT: '100',
    LOG_LEVEL: process.env.LOG_LEVEL || 'warn',
  })

  // The configuration is read from the environment as soon as these are loaded
  const { closeDb, isConnected } = require('../db/client') as typeof import('../db/client')
  require('../start')

  const stop = () => {
    console.log('\nStopping...')
    // Every change was already saved. This only tidies up the database file
    closeDb()
    process.exit(0)
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  process.on('SIGHUP', stop)

  for (let i = 0; i < 240 && !(await canConnect(settings.port)); i++) await wait(250)
  if (!(await canConnect(settings.port))) throw new Error('Agnai took too long to start.')
  if (!isConnected()) throw new Error(`The database could not be opened: ${DB_FILE}`)

  const password = isNew
    ? settings.password
    : `the one you chose, or the first one in ${path.join(DATA, 'settings.json')}`

  console.log(`
Agnai is running. Keep this window open.

  On this computer:   http://localhost:${settings.port}
${lanAddresses()
  .map((ip) => `  On other devices:   http://${ip}:${settings.port}`)
  .join('\n')}

  Username: ${settings.username}
  Password: ${password}

Your characters, chats and images are in ${DATA}
Press Ctrl+C to stop.
`)
}

main().catch((ex) => {
  console.error(`\n${ex?.message || ex}\n`)
  process.exit(1)
})
