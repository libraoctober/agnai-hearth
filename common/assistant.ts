import type { AppSchema } from './types/schema'
import { listSources } from './web-search'

type Message = Pick<AppSchema.AssistantMessage, '_id' | 'parent' | 'role' | 'createdAt'>

/** An answer that is being written */
export type AssistantJob = {
  messageId: string
  parent: string
  text: string
  thoughts: string
  /** What is happening before the answer begins, such as a web search */
  status?: string
}

/**
 * Editing a question or regenerating an answer adds a sibling, so nothing is ever overwritten.
 * The visible conversation is the path from the first message to the selected leaf.
 */
export function getAssistantPath<T extends Message>(messages: T[], leafId?: string): T[] {
  const map = new Map(messages.map((msg) => [msg._id, msg]))
  const path: T[] = []
  const seen = new Set<string>()

  let current = leafId ? map.get(leafId) : undefined
  if (!current) current = messages.slice().sort(byDate).pop()

  while (current && !seen.has(current._id)) {
    seen.add(current._id)
    path.unshift(current)
    current = map.get(current.parent)
  }

  return path
}

/** Pinned conversations come first. Otherwise, the order is kept */
export function sortPinned<T extends Pick<AppSchema.AssistantChat, 'pinned'>>(chats: T[]): T[] {
  return chats.filter((chat) => chat.pinned).concat(chats.filter((chat) => !chat.pinned))
}

/** Every version of a message, oldest first */
export function getAssistantVersions<T extends Message>(messages: T[], msg: T): T[] {
  return messages.filter((m) => m.parent === msg.parent && m.role === msg.role).sort(byDate)
}

/** The end of the most recent conversation that contains this message */
export function getAssistantLeaf<T extends Message>(messages: T[], id: string): string {
  const children = new Map<string, T[]>()
  for (const msg of messages) {
    children.set(msg.parent, (children.get(msg.parent) || []).concat(msg))
  }

  const seen = new Set<string>()
  let leaf = id
  while (!seen.has(leaf)) {
    seen.add(leaf)
    const next = children.get(leaf)?.sort(byDate).pop()
    if (!next) break
    leaf = next._id
  }
  return leaf
}

/**
 * Removes one message and keeps the rest of the conversation. Whatever followed it now follows its
 * neighbor: another version of the same message, or else the message before it.
 */
export function withoutAssistantMessage<T extends Message>(
  messages: T[],
  id: string,
  leafId?: string
) {
  const msg = messages.find((m) => m._id === id)
  if (!msg) return { messages, moved: [] as T[], leafId: leafId || '' }

  const others = getAssistantVersions(messages, msg).filter((m) => m._id !== id)
  const other = others.filter((m) => byDate(m, msg) < 0).pop() || others[0]
  // An answer to another version of the question would be confusing, so that version shows its own
  const ownLeaf = other && msg.role === 'user' ? getAssistantLeaf(messages, other._id) : undefined

  const parent = other?._id ?? msg.parent
  const moved = messages.filter((m) => m.parent === id).map((m) => ({ ...m, parent }))
  const next = messages
    .filter((m) => m._id !== id)
    .map((m) => moved.find((item) => item._id === m._id) || m)

  const path = getAssistantPath(messages, leafId)
  const leaf = path[path.length - 1]?._id
  const visible = path.some((m) => m._id === id)

  let nextLeaf = leaf || ''
  if (visible && ownLeaf) nextLeaf = ownLeaf
  else if (leaf === id) nextLeaf = other ? getAssistantLeaf(next, other._id) : msg.parent
  // The first message was the only one in this conversation
  if (!next.some((m) => m._id === nextLeaf)) nextLeaf = getAssistantPath(next).pop()?._id || ''

  return { messages: next, moved, leafId: nextLeaf }
}

/** Some models write their reasoning at the start of the answer instead of sending it separately */
export function splitThoughts(text: string, thoughts = '') {
  const match = /^\s*<think>([\s\S]*?)(<\/think>|$)/.exec(text)
  if (!match) return { text, thoughts }
  return { text: text.slice(match[0].length).trimStart(), thoughts: thoughts + match[1].trim() }
}

export function toAssistantTitle(text: string) {
  const line = text.trim().split('\n')[0].replace(/\s+/g, ' ').trim()
  return line.length > 60 ? `${line.slice(0, 57).trimEnd()}...` : line || 'New chat'
}

/**
 * A rough estimate which is safe for every model: English averages about 4 characters for each token,
 * while other languages and code use more tokens.
 */
export function estimateTokens(text: string) {
  let wide = 0
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 0x2e7f) wide++
  return Math.ceil((text.length - wide) / 3 + wide * 1.5)
}

const IMAGE_TOKENS = 1500

export function toAssistantPayload(
  path: Array<Pick<AppSchema.AssistantMessage, 'role' | 'text' | 'images' | 'sources'>>,
  opts: { systemPrompt?: string; maxTokens: number }
) {
  const system = opts.systemPrompt?.trim()
  let budget = opts.maxTokens - estimateTokens(system || '')

  const sent: Array<Pick<AppSchema.AssistantMessage, 'role' | 'text' | 'images'>> = []
  let count = 0
  for (const item of path.slice().reverse()) {
    const msg = withSources(item)
    budget -= estimateTokens(msg.text) + (msg.images?.length || 0) * IMAGE_TOKENS
    // The question itself is always sent
    if (budget < 0 && sent.length) break

    const next = sent[0]
    if (next?.role === msg.role) {
      // Many services require that the roles alternate, but a message between these was deleted
      next.text = `${msg.text}\n\n${next.text}`.trim()
      next.images = (msg.images || []).concat(next.images || [])
    } else sent.unshift({ role: msg.role, text: msg.text, images: msg.images })
    count++
  }

  // Many services require that the first message is from the user
  if (count === path.length && sent[0]?.role === 'assistant') {
    sent.unshift({ role: 'user', text: '(This message was deleted)' })
  }
  while (sent.length > 1 && sent[0].role === 'assistant') sent.shift()

  const messages: Array<{ role: string; content: any }> = sent.map((msg) => ({
    role: msg.role,
    content: msg.images?.length
      ? [
          { type: 'text', text: msg.text },
          ...msg.images.map((url) => ({ type: 'image_url', image_url: { url } })),
        ]
      : msg.text,
  }))

  if (system) messages.unshift({ role: 'system', content: system })
  return messages
}

function withSources<T extends Pick<AppSchema.AssistantMessage, 'text' | 'sources'>>(msg: T): T {
  if (!msg.sources?.length) return msg
  return { ...msg, text: `${msg.text}\n\n[${listSources(msg.sources)}]` }
}

/** Whether an address belongs to a service on the internet, and not to a program in the home network */
export function isHostedUrl(url?: string) {
  if (!url) return false
  let host = ''
  try {
    host = new URL(url.includes('://') ? url : `http://${url}`).hostname.toLowerCase()
  } catch (ex) {
    return false
  }

  if (host.startsWith('[') || !host.includes('.')) return false
  if (/\.(local|lan|home|internal|arpa)$/.test(host)) return false
  return !/^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(
    host
  )
}

function byDate(left: Message, right: Message) {
  return left.createdAt < right.createdAt ? -1 : left.createdAt > right.createdAt ? 1 : 0
}
