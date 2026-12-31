import { Router } from 'express'
import { v4 } from 'uuid'
import { store } from '../db'
import { now } from '../db/util'
import { createInferenceStream } from '../adapter/generate'
import { AppLog } from '../middleware'
import { loggedIn } from './auth'
import { errors, handle, StatusError } from './wrap'
import { sendOne } from './ws'
import {
  AssistantJob,
  isHostedUrl,
  getAssistantPath,
  splitThoughts,
  toAssistantPayload,
  toAssistantTitle,
  withoutAssistantMessage,
} from '/common/assistant'
import { defaultPresets, isDefaultPreset } from '/common/default-preset'
import { getPresetConnection } from '/common/providers'
import { renderMessagesToPrompt } from '/common/template-messages'
import { AppSchema } from '/common/types'
import { deepClone } from '/common/util'
import { assertValid } from '/common/valid'
import { createSearchTracker, getSearchModel, withModel } from '/common/web-search'

/** How often the unfinished answer is sent to the user's devices */
const UPDATE_MS = 100

/** Used for hosted services, because presets are usually limited to much less than they support */
const HOSTED_CONTEXT = 100_000

const CONTINUE =
  'Continue your previous message exactly where it stopped. Do not repeat anything and do not add an introduction.'

type Job = AssistantJob & { signal: AbortController }

/** Answers keep being written when the browser is closed. There can be one for each chat */
const jobs = new Map<string, Job>()

const listChats = handle(async ({ userId }) => {
  return { chats: await store.assistant.getChats(userId) }
})

const getChat = handle(async ({ userId, params }) => {
  const chat = await store.assistant.getChat(userId, params.id)
  const messages = await store.assistant.getMessages(chat._id)
  return { chat, messages, job: toPublicJob(jobs.get(chat._id)) }
})

const createChat = handle(async ({ userId, body }) => {
  assertValid(
    { presetId: 'string?', reasoning: 'boolean?', search: 'boolean?', systemPrompt: 'string?' },
    body
  )
  const chat = await store.assistant.createChat(userId, {
    presetId: body.presetId,
    reasoning: body.reasoning,
    search: body.search,
    systemPrompt: body.systemPrompt,
  })
  sendOne(userId, { type: 'assistant-chat', chat })
  return chat
})

const updateChat = handle(async ({ userId, params, body }) => {
  assertValid(
    {
      name: 'string?',
      presetId: 'string?',
      reasoning: 'boolean?',
      search: 'boolean?',
      systemPrompt: 'string?',
      leafId: 'string?',
      pinned: 'boolean?',
    },
    body
  )
  await store.assistant.getChat(userId, params.id)
  return saveChat(userId, params.id, {
    name: body.name,
    presetId: body.presetId,
    reasoning: body.reasoning,
    search: body.search,
    systemPrompt: body.systemPrompt,
    leafId: body.leafId,
    pinned: body.pinned,
  })
})

const deleteChat = handle(async ({ userId, params }) => {
  await store.assistant.getChat(userId, params.id)
  jobs.get(params.id)?.signal.abort()
  jobs.delete(params.id)
  await store.assistant.deleteChat(userId, params.id)
  sendOne(userId, { type: 'assistant-deleted', chatId: params.id })
  return { success: true }
})

const sendMessage = handle(async ({ userId, params, body, authed, log }) => {
  assertValid({ text: 'string', images: ['string?'], parent: 'string' }, body)
  const chat = await store.assistant.getChat(userId, params.id)
  assertIdle(chat._id)

  const images = (body.images || []).filter((image) => image.startsWith('data:image/'))
  if (!body.text.trim() && !images.length) throw new StatusError('The message is empty', 400)

  if (body.parent) {
    const messages = await store.assistant.getMessages(chat._id)
    if (!messages.some((msg) => msg._id === body.parent)) throw errors.BadRequest
  }

  // Do not save a question that can't be answered
  const preset = await getPreset(authed!, chat)

  const message = await store.assistant.createMessage({
    _id: v4(),
    chatId: chat._id,
    parent: body.parent,
    role: 'user',
    text: body.text,
    images: images.length ? images : undefined,
  })
  sendOne(userId, { type: 'assistant-message', chatId: chat._id, message })

  const next = await saveChat(userId, chat._id, {
    leafId: message._id,
    updatedAt: now(),
    name: chat.name || toAssistantTitle(body.text || 'Image'),
  })

  void generate({ user: authed!, chat: next, preset, log, parent: message._id })
  return { success: true, message }
})

const deleteMessage = handle(async ({ userId, params }) => {
  const chat = await store.assistant.getChat(userId, params.id)
  const before = await store.assistant.getMessages(chat._id)
  if (!before.some((msg) => msg._id === params.messageId)) throw errors.NotFound
  assertIdle(chat._id)

  // What follows is attached first, so that nothing is lost if this is interrupted
  const { messages, moved, leafId } = withoutAssistantMessage(before, params.messageId, chat.leafId)
  for (const msg of moved) await store.assistant.updateMessage(msg._id, { parent: msg.parent })
  await store.assistant.deleteMessage(chat._id, params.messageId)

  sendOne(userId, { type: 'assistant-messages', chatId: chat._id, messages })
  await saveChat(userId, chat._id, { leafId })
  return { success: true }
})

const regenerate = handle(async ({ userId, params, body, authed, log }) => {
  assertValid({ parent: 'string' }, body)
  const chat = await store.assistant.getChat(userId, params.id)
  assertIdle(chat._id)

  const messages = await store.assistant.getMessages(chat._id)
  const parent = messages.find((msg) => msg._id === body.parent)
  if (parent?.role !== 'user') throw errors.BadRequest

  const preset = await getPreset(authed!, chat)
  void generate({ user: authed!, chat, preset, log, parent: parent._id })
  return { success: true }
})

const continueMessage = handle(async ({ userId, params, body, authed, log }) => {
  assertValid({ messageId: 'string' }, body)
  const chat = await store.assistant.getChat(userId, params.id)
  assertIdle(chat._id)

  const messages = await store.assistant.getMessages(chat._id)
  const previous = messages.find((msg) => msg._id === body.messageId)
  if (previous?.role !== 'assistant') throw errors.BadRequest

  const preset = await getPreset(authed!, chat)
  void generate({ user: authed!, chat, preset, log, parent: previous.parent, previous })
  return { success: true }
})

const stopMessage = handle(async ({ userId, params }) => {
  const chat = await store.assistant.getChat(userId, params.id)
  jobs.get(chat._id)?.signal.abort()
  return { success: true }
})

type GenerateOpts = {
  user: AppSchema.User
  chat: AppSchema.AssistantChat
  preset: Partial<AppSchema.UserGenPreset>
  log: AppLog
  parent: string
  /** This answer is extended, instead of creating a new one */
  previous?: AppSchema.AssistantMessage
}

async function generate({ user, chat, preset, log, parent, previous }: GenerateOpts) {
  const job: Job = {
    messageId: previous?._id || v4(),
    parent,
    text: previous?.text || '',
    thoughts: previous?.thoughts || '',
    signal: new AbortController(),
  }
  jobs.set(chat._id, job)

  let sent = 0
  const update = (force?: boolean) => {
    if (!force && Date.now() - sent < UPDATE_MS) return
    sent = Date.now()
    sendOne(user._id, { type: 'assistant-partial', chatId: chat._id, job: toPublicJob(job) })
  }
  update(true)

  let error = ''
  let model = ''
  let stop = ''

  // Only replaces the part that is being generated now
  const write = (text: string) => {
    if (!text) return
    const split = splitThoughts(text, thoughts)
    job.text = (previous?.text || '') + split.text
    job.thoughts = split.thoughts
  }
  let thoughts = job.thoughts
  const search =
    chat.search && getSearchModel(preset, user.providers) ? createSearchTracker() : null

  try {
    const messages = await store.assistant.getMessages(chat._id)
    const path: Array<Pick<AppSchema.AssistantMessage, 'role' | 'text' | 'images' | 'sources'>> =
      getAssistantPath(messages, previous?._id || parent)
    if (previous) path.push({ role: 'user', text: CONTINUE })

    const { settings, maxTokens } = toAssistantSettings(user, chat, preset)
    const systemPrompt = search
      ? `${chat.systemPrompt || ''}\n\nToday is ${new Date().toDateString()}.`.trim()
      : chat.systemPrompt
    const payload = toAssistantPayload(path, { systemPrompt, maxTokens })

    // Only used by services that do not support chat messages
    const plain = renderMessagesToPrompt(
      settings as AppSchema.GenSettings,
      payload.map((msg) => ({
        role: msg.role,
        content: Array.isArray(msg.content) ? msg.content[0].text : msg.content,
      }))
    )

    const { stream } = await createInferenceStream({
      user: deepClone(user),
      log,
      prompt: plain.prompt,
      messages: payload,
      settings,
      stop: !settings.noTokenLimit && settings.modelFormat && plain.stop ? [plain.stop] : [],
      signal: job.signal,
      webSearch: !!search,
    })

    for await (const gen of stream) {
      if (job.signal.signal.aborted) break
      let changed = false

      if (typeof gen === 'string') write(gen)
      else if ('search' in gen) {
        const status = search?.update(gen.search)
        if (status === undefined) continue
        job.status = status
        changed = true
        // The thoughts before and after a search are separate
        if (thoughts && !thoughts.endsWith('\n\n')) thoughts += '\n\n'
      } else if ('partial' in gen) write(gen.partial)
      else if ('thoughts' in gen) {
        thoughts += gen.thoughts || ''
        job.thoughts = thoughts
      } else if ('meta' in gen) {
        model = gen.meta?.model || model
        stop = gen.meta?.stop || stop
        continue
      } else if ('error' in gen) {
        error = `${gen.error}`
        break
      } else continue

      update(changed)
    }
  } catch (ex: any) {
    error = `${ex?.message || ex}`
    if (!job.signal.signal.aborted) log.error({ err: ex }, 'Assistant response failed')
  }

  if (job.signal.signal.aborted) error = ''

  // The chat was deleted in the meantime
  if (jobs.get(chat._id) !== job) return

  try {
    if (!error && !job.text && !job.signal.signal.aborted) {
      error = 'The AI service returned an empty answer. Try again.'
    }

    const web = search?.result()
    const offset = Array.from(previous?.text || '').length
    const known = previous?.sources || []

    const props = {
      text: job.text,
      sources: known.concat(web?.sources || []),
      citations: (previous?.citations || []).concat(
        (web?.citations || []).map(({ source, end }) => ({
          source: source + known.length,
          end: end + offset,
        }))
      ),
      thoughts: job.thoughts || undefined,
      model: model || undefined,
      // OpenAI compatible services use "length", Google and Anthropic have their own names
      incomplete: !!error || job.signal.signal.aborted || /^(length|max_tokens)$/i.test(stop),
    }

    if (job.text) {
      const message = previous
        ? await store.assistant.updateMessage(previous._id, props)
        : await store.assistant.createMessage({
            _id: job.messageId,
            chatId: chat._id,
            parent,
            role: 'assistant',
            ...props,
          })
      sendOne(user._id, { type: 'assistant-message', chatId: chat._id, message })
      await saveChat(user._id, chat._id, { leafId: job.messageId, updatedAt: now() })
    }
  } catch (ex: any) {
    log.error({ err: ex }, 'Could not save assistant response')
    error = `The answer could not be saved: ${ex?.message || ex}`
  } finally {
    jobs.delete(chat._id)
    sendOne(user._id, { type: 'assistant-done', chatId: chat._id, error: error || undefined })
  }
}

async function saveChat(
  userId: string,
  chatId: string,
  update: Parameters<typeof store.assistant.updateChat>[2]
) {
  const chat = await store.assistant.updateChat(userId, chatId, update)
  sendOne(userId, { type: 'assistant-chat', chat })
  return chat
}

async function getPreset(
  user: AppSchema.User,
  chat: Pick<AppSchema.AssistantChat, 'presetId' | 'search'>
) {
  const id = chat.presetId || user.defaultPreset
  if (id && isDefaultPreset(id)) {
    return deepClone(defaultPresets[id]) as Partial<AppSchema.UserGenPreset>
  }

  const preset = id ? await store.presets.getUserPresetInternal(id) : undefined
  if (preset?.userId === user._id) {
    const model = chat.search && getSearchModel(preset, user.providers)
    return model ? withModel(preset, model) : preset
  }

  throw new StatusError('Choose a preset first. It decides which AI service and model to use.', 400)
}

/** The preset provides the service, model and temperature. Everything meant for roleplay is left out */
function toAssistantSettings(
  user: AppSchema.User,
  chat: AppSchema.AssistantChat,
  preset: Partial<AppSchema.UserGenPreset>
) {
  const conn = getPresetConnection(preset, user.providers)
  const service = conn.service || preset.service
  const known = !!conn.provider?.provider.startsWith('known-')
  const isClaude = service === 'claude' || service === 'claude-v2' || conn.format === 'claude'
  const hosted =
    known ||
    isClaude ||
    service === 'openai' ||
    service === 'openrouter' ||
    conn.format === 'gemini'

  const settings: Partial<AppSchema.UserGenPreset> = {
    ...preset,
    presetMode: 'advanced',
    useMaxContext: false,
    streamResponse: true,
    swipesPerGeneration: 1,
    stopSequences: [],
    disableNameStops: true,
    jsonEnabled: false,
    phraseBias: undefined,
    frequencyPenalty: 0,
    presencePenalty: 0,
    repetitionPenalty: 1,
    reasoning: {
      ...preset.reasoning,
      enabled: chat.reasoning ?? preset.reasoning?.enabled ?? false,
      exclude: false,
    } as AppSchema.UserGenPreset['reasoning'],
  }

  // Services which were added by their address, instead of being picked from the list
  const url = (conn.preset.thirdPartyUrl || preset.thirdPartyUrl)?.toLowerCase()
  const large = hosted || !!url?.includes('api.deepseek.com')
  const unlimited = hosted || isHostedUrl(url)

  // Anthropic requires a limit. Everywhere else the service's own maximum applies
  if (isClaude) settings.maxTokens = Math.max(preset.maxTokens || 0, 8192)
  else if (unlimited) settings.noTokenLimit = true
  else settings.maxTokens = Math.max(preset.maxTokens || 0, 2048)

  const context = large
    ? preset.openRouterModel?.context_length || HOSTED_CONTEXT
    : preset.maxContextLength || 8192
  const reserved = Math.min(settings.maxTokens || 8192, context / 2)

  return {
    settings,
    maxTokens: Math.floor(Math.min(context, large ? HOSTED_CONTEXT : context) - reserved),
  }
}

function assertIdle(chatId: string) {
  if (jobs.has(chatId)) throw new StatusError('Wait until the current answer is finished', 409)
}

function toPublicJob(job?: Job): AssistantJob | undefined {
  if (!job) return
  const { signal, ...rest } = job
  return rest
}

const router = Router()
router.use(loggedIn)
router.get('/', listChats)
router.post('/', createChat)
router.get('/:id', getChat)
router.post('/:id', updateChat)
router.delete('/:id', deleteChat)
router.delete('/:id/messages/:messageId', deleteMessage)
router.post('/:id/send', sendMessage)
router.post('/:id/regenerate', regenerate)
router.post('/:id/continue', continueMessage)
router.post('/:id/stop', stopMessage)

export default router
