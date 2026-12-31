import { api } from './api'
import { createStore } from './create'
import { subscribe } from './socket'
import { toastStore } from './toasts'
import type { AssistantJob } from '/common/assistant'
import type { AppSchema } from '/common/types'

type AssistantState = {
  loaded: boolean
  chats: AppSchema.AssistantChat[]

  /** The conversation that is open */
  activeId: string
  messages: AppSchema.AssistantMessage[]
  loadedId: string

  /** Answers that are being written, by chat ID */
  jobs: Record<string, AssistantJob | undefined>
  errors: Record<string, string | undefined>
}

const initState: AssistantState = {
  loaded: false,
  chats: [],
  activeId: '',
  messages: [],
  loadedId: '',
  jobs: {},
  errors: {},
}

type ChatUpdate = Partial<
  Pick<
    AppSchema.AssistantChat,
    | 'name'
    | 'presetId'
    | 'systemPrompt'
    | 'reasoning'
    | 'leafId'
    | 'pinned'
    | 'search'
    | 'updatedAt'
  >
>

export const assistantStore = createStore<AssistantState>(
  'assistant',
  initState
)((get, set) => {
  return {
    async list() {
      const res = await api.get<{ chats: AppSchema.AssistantChat[] }>('/assistant')
      if (res.error) toastStore.error(`Could not load AI chats: ${res.error}`)
      if (res.result) return { chats: res.result.chats, loaded: true }
    },

    async open(_, chatId: string, onMissing?: () => void) {
      const isSame = get().activeId === chatId
      set({ activeId: chatId, ...(isSame ? {} : { messages: [], loadedId: '' }) })
      if (!chatId) return

      let res = await fetchChat(chatId)

      // A message that arrived while loading can be missing from the result
      for (let i = 0; i < 5 && res.outdated && get().activeId === chatId; i++) {
        res = await fetchChat(chatId)
      }

      // Another conversation was opened in the meantime
      if (get().activeId !== chatId) return

      if (res.error || !res.result) {
        if (res.status === 404) onMissing?.()
        else toastStore.error(`Could not load conversation: ${res.error}`)
        return
      }

      const { chat, messages, job } = res.result
      return {
        messages,
        loadedId: chatId,
        chats: withChat(get().chats, chat),
        jobs: { ...get().jobs, [chatId]: job },
      }
    },

    async create(
      _,
      props: Pick<AppSchema.AssistantChat, 'presetId' | 'reasoning' | 'systemPrompt'>,
      onSuccess: (chat: AppSchema.AssistantChat) => void
    ) {
      const res = await api.post<AppSchema.AssistantChat>('/assistant', props)
      if (!res.result) {
        toastStore.error(`Could not create conversation: ${res.error}`)
        return
      }
      set({ chats: withChat(get().chats, res.result) })
      onSuccess(res.result)
    },

    async update(_, chatId: string, update: ChatUpdate) {
      const chat = get().chats.find((c) => c._id === chatId)
      if (chat) set({ chats: withChat(get().chats, { ...chat, ...update }) })

      const res = await api.post(`/assistant/${chatId}`, update)
      if (res.error) {
        toastStore.error(`Could not save: ${res.error}`)
        if (chat) return { chats: withChat(get().chats, chat) }
      }
    },

    async remove(_, chatId: string, onSuccess?: () => void) {
      const res = await api.method('delete', `/assistant/${chatId}`)
      if (res.error) {
        toastStore.error(`Could not delete conversation: ${res.error}`)
        return
      }
      set(withoutChat(get(), chatId))
      onSuccess?.()
    },

    async send(
      _,
      chatId: string,
      msg: { text: string; images: string[]; parent: string },
      onError?: () => void
    ) {
      set({ errors: { ...get().errors, [chatId]: undefined } })
      const res = await api.post(`/assistant/${chatId}/send`, msg)
      if (res.error) {
        onError?.()
        return { errors: { ...get().errors, [chatId]: res.error } }
      }
    },

    async removeMessage(_, chatId: string, messageId: string) {
      const res = await api.method('delete', `/assistant/${chatId}/messages/${messageId}`)
      if (res.error) toastStore.error(`Could not delete message: ${res.error}`)
    },

    async regenerate(_, chatId: string, parent: string) {
      set({ errors: { ...get().errors, [chatId]: undefined } })
      const res = await api.post(`/assistant/${chatId}/regenerate`, { parent })
      if (res.error) return { errors: { ...get().errors, [chatId]: res.error } }
    },

    async continue(_, chatId: string, messageId: string) {
      set({ errors: { ...get().errors, [chatId]: undefined } })
      const res = await api.post(`/assistant/${chatId}/continue`, { messageId })
      if (res.error) return { errors: { ...get().errors, [chatId]: res.error } }
    },

    async stop(_, chatId: string) {
      const res = await api.post(`/assistant/${chatId}/stop`)
      if (res.error) toastStore.error(`Could not stop: ${res.error}`)
    },
  }
})

/** Counts everything that changes a conversation, except the text of an unfinished answer */
let changes = 0

async function fetchChat(chatId: string) {
  const before = changes
  const res = await api.get<{
    chat: AppSchema.AssistantChat
    messages: AppSchema.AssistantMessage[]
    job?: AssistantJob
  }>(`/assistant/${chatId}`)
  return { ...res, outdated: before !== changes }
}

function withChat(chats: AppSchema.AssistantChat[], chat: AppSchema.AssistantChat) {
  return chats
    .filter((c) => c._id !== chat._id)
    .concat(chat)
    .sort((l, r) => (l.updatedAt < r.updatedAt ? 1 : l.updatedAt > r.updatedAt ? -1 : 0))
}

function withoutChat(state: AssistantState, chatId: string): Partial<AssistantState> {
  return {
    chats: state.chats.filter((c) => c._id !== chatId),
    jobs: { ...state.jobs, [chatId]: undefined },
  }
}

// The server sends every change to all devices of the user

subscribe('assistant-chat', { chat: 'any' }, ({ chat }) => {
  assistantStore.setState({ chats: withChat(assistantStore.getState().chats, chat) })
})

subscribe('assistant-deleted', { chatId: 'string' }, ({ chatId }) => {
  assistantStore.setState(withoutChat(assistantStore.getState(), chatId))
})

subscribe('assistant-message', { chatId: 'string', message: 'any' }, ({ chatId, message }) => {
  changes++
  const { activeId, messages } = assistantStore.getState()
  if (activeId !== chatId || !message) return
  assistantStore.setState({
    messages: messages.filter((msg) => msg._id !== message._id).concat(message),
  })
})

/** A message was deleted, and the ones after it may have moved */
subscribe('assistant-messages', { chatId: 'string', messages: 'any' }, ({ chatId, messages }) => {
  changes++
  if (assistantStore.getState().activeId === chatId) assistantStore.setState({ messages })
})

subscribe('assistant-partial', { chatId: 'string', job: 'any' }, ({ chatId, job }) => {
  const { jobs, errors } = assistantStore.getState()
  assistantStore.setState({
    jobs: { ...jobs, [chatId]: job },
    ...(errors[chatId] ? { errors: { ...errors, [chatId]: undefined } } : {}),
  })
})

subscribe('assistant-done', { chatId: 'string', error: 'string?' }, ({ chatId, error }) => {
  changes++
  const { jobs, errors } = assistantStore.getState()
  assistantStore.setState({
    jobs: { ...jobs, [chatId]: undefined },
    errors: { ...errors, [chatId]: error },
  })
})

/** A phone disconnects when its screen is off, so anything sent in the meantime was missed */
function refresh() {
  const { activeId, loaded } = assistantStore.getState()
  if (loaded) assistantStore.list()
  if (activeId) assistantStore.open(activeId)
}

let connected = false
subscribe('connected', { uid: 'string' }, () => {
  if (connected) refresh()
  connected = true
})

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refresh()
})
