import { config } from '../config'
import { logger } from '../middleware'
import { AllDoc, Doc } from '../../common/types/schema'
import { Collection, Database } from './sqlite'

let database: Database | null = null

export async function connect() {
  if (!config.db.file) {
    logger.info(`No database file provided: Running in anonymous-only mode`)
    return
  }

  try {
    database = new Database(config.db.file)
    logger.info({ file: config.db.file }, 'Opened database')
    return database
  } catch (ex) {
    logger.error({ err: ex }, `Could not open the database: Running in anonymous-only mode`)
  }
}

export function getDb() {
  if (!database) throw new Error('Database not yet initialised')
  return database
}

export function closeDb() {
  database?.close()
  database = null
}

export function db<T extends AllDoc['kind']>(kind: T): Collection<Doc<T>> {
  return getDb().collection<Doc<T>>(kind)
}

export function catchErr(err?: any): null {
  return null
}

export function isConnected() {
  return !!database
}

export async function createIndexes() {
  await db('chat-member').createIndex({ chatId: 1 }, { name: 'chat-messages_chatId' }) // This index name is a typo, but can't be changed due to already being shipped
  await db('chat-member').createIndex({ userId: 1 }, { name: 'chat-members_userId' })
  await db('profile').createIndex({ userId: 1 }, { name: 'profiles_userId' })

  await db('character').createIndex({ userId: 1 }, { name: 'characters_userId' })

  await db('chat').createIndex({ userId: 1 }, { name: 'chats_userId' })
  await db('chat').createIndex({ characterId: 1, userId: 1 }, { name: 'chats_characterId_userId' })

  await db('memory').createIndex({ userId: 1 }, { name: 'memory_userId' })

  await db('gen-setting').createIndex({ userId: 1 }, { name: 'gen-setting_userId' })
  await db('image-preset').createIndex({ userId: 1 }, { name: 'image-preset_userId' })

  await db('chat-message').createIndex({ chatId: 1 }, { name: 'chatmessages_chatId' })
  await db('chat-message').createIndex(
    { chatId: 1, kind: 1, createdAt: -1 },
    { name: 'chatmessages_chatId_kind_createdAt' }
  )

  await db('assistant-chat').createIndex({ userId: 1 }, { name: 'assistant-chat_userId' })
  await db('assistant-message').createIndex({ chatId: 1 }, { name: 'assistant-message_chatId' })

  await db('scenario').createIndex({ userId: 1 }, { name: 'scenario_userId' })

  await db('apikey').createIndex({ userId: 1 }, { name: 'apikey_userId' })
  await db('apikey').createIndex({ apikey: 1 }, { name: 'apikey_apikey' })
  await db('apikey').createIndex({ code: 1 }, { name: 'apikey_code' })

  await db('prompt-template').createIndex({ userId: 1 }, { name: 'prompt-templates_userId' })
  await db('configuration').createIndex(
    { kind: 1 },
    { unique: true, name: 'configuration_unique_kind' }
  )

  await db('user').createIndex({ username: 1 }, { name: 'user_username' })
  await db('user').createIndex({ kind: 1, username: 1 }, { name: 'user_kind_username' })
  await db('user').createIndex({ apiKey: 1 }, { name: 'user_apiKey' })
  await db('user').createIndex({ resetCode: 1 }, { name: 'user_resetCode' })
  await db('user').createIndex({ patreonUserId: 1 }, { name: 'user_patreonUserId' })
  await db('user').createIndex(
    { 'patreon.user.attributes.email': 1 },
    { name: 'user_patreonEmail' }
  )
  await db('user').createIndex({ 'google.sub': 1 }, { name: 'user_googleSub' })
  await db('user').createIndex({ 'google.email': 1 }, { name: 'user_googleEmail' })

  await db('saga-template').createIndex({ userId: 1 }, { name: 'saga-template_userId' })
  await db('saga-session').createIndex({ userId: 1 }, { name: 'saga-session_userId' })
  await db('saga-session').createIndex({ templateId: 1 }, { name: 'saga-session_templateId' })

  await db('chat-lock').createIndex({ kind: 1, chatLock: 1 }, { name: 'chat-lock_kind_chatlock' })
  await db('evtstore-events' as any).createIndex(
    { aggregateId: 1, stream: 1, position: 1 },
    { name: 'evtstore-events_aggId_stream_position' }
  )
}
