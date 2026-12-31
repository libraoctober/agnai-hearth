import { randomBytes } from 'crypto'
import * as fs from 'fs'
import * as net from 'net'
import * as os from 'os'
import * as path from 'path'

/** The folder with `Start Agnai.bat`. The bundled server is located in `app/server` */
export const ROOT = path.resolve(__dirname, '..', '..')
export const DATA = path.resolve(process.env.AGNAI_DATA || path.join(ROOT, 'data'))
export const BACKUPS = path.resolve(process.env.AGNAI_BACKUPS || path.join(ROOT, 'backups'))
export const ASSETS = path.join(DATA, 'images')
export const DB_FILE = path.join(DATA, 'agnai.db')
const SETTINGS = path.join(DATA, 'settings.json')

type Settings = { port: number; username: string; password: string; secret: string }

export function loadSettings(): Settings {
  fs.mkdirSync(ASSETS, { recursive: true })
  if (fs.existsSync(SETTINGS)) {
    // Notepad may add an invisible character to the start of the file
    const json = fs.readFileSync(SETTINGS, 'utf8').replace(/^\uFEFF/, '')
    return JSON.parse(json)
  }

  const settings: Settings = {
    port: 3001,
    username: 'admin',
    password: randomBytes(6).toString('hex'),
    secret: randomBytes(32).toString('hex'),
  }
  fs.writeFileSync(SETTINGS, JSON.stringify(settings, null, 2))
  return settings
}

export function canConnect(port: number) {
  return new Promise<boolean>((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1' })
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.once('error', () => resolve(false))
  })
}

export function lanAddresses() {
  return Object.values(os.networkInterfaces())
    .flatMap((list) => list || [])
    .filter((i) => i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.'))
    .map((i) => i.address)
    .sort((a, b) => Number(b.startsWith('192.168.')) - Number(a.startsWith('192.168.')))
}

export function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
