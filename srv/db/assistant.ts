import { v4 } from 'uuid'
import { AppSchema } from '../../common/types/schema'
import { db } from './client'
import { now } from './util'
import { errors } from '../api/wrap'

export async function getChats(userId: string) {
  return db('assistant-chat').find({ userId }).sort({ updatedAt: -1 }).toArray()
}

/** Throws unless the chat belongs to the user */
export async function getChat(userId: string, id: string) {
  const chat = await db('assistant-chat').findOne({ _id: id, userId })
  if (!chat) throw errors.NotFound
  return chat
}

export async function getMessages(chatId: string) {
  return db('assistant-message').find({ chatId }).sort({ createdAt: 1 }).toArray()
}

export async function createChat(
  userId: string,
  props: Pick<AppSchema.AssistantChat, 'presetId' | 'reasoning' | 'search' | 'systemPrompt'>
) {
  const chat: AppSchema.AssistantChat = {
    _id: v4(),
    kind: 'assistant-chat',
    userId,
    name: '',
    ...props,
    createdAt: now(),
    updatedAt: now(),
  }
  await db('assistant-chat').insertOne(chat)
  return chat
}

export async function updateChat(
  userId: string,
  id: string,
  update: Partial<Omit<AppSchema.AssistantChat, '_id' | 'kind' | 'userId'>>
) {
  await db('assistant-chat').updateOne({ _id: id, userId }, { $set: update })
  return getChat(userId, id)
}

export async function deleteChat(userId: string, id: string) {
  await getChat(userId, id)
  await db('assistant-message').deleteMany({ chatId: id })
  await db('assistant-chat').deleteOne({ _id: id, userId })
}

export async function createMessage(
  props: Omit<AppSchema.AssistantMessage, 'kind' | 'createdAt' | 'updatedAt'>
) {
  const msg: AppSchema.AssistantMessage = {
    ...props,
    kind: 'assistant-message',
    createdAt: now(),
    updatedAt: now(),
  }
  await db('assistant-message').insertOne(msg)
  return msg
}

export async function deleteMessage(chatId: string, id: string) {
  await db('assistant-message').deleteOne({ _id: id, chatId })
}

export async function updateMessage(id: string, update: Partial<AppSchema.AssistantMessage>) {
  await db('assistant-message').updateOne({ _id: id }, { $set: { ...update, updatedAt: now() } })
  return db('assistant-message').findOne({ _id: id })
}
