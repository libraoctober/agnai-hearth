import './assistant.css'
import '../Chat/components/Message.css'
import { A, useNavigate, useParams } from '@solidjs/router'
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  on,
  onCleanup,
  onMount,
  Show,
  Switch,
} from 'solid-js'
import Brain from 'lucide-solid/icons/brain'
import ChevronLeft from 'lucide-solid/icons/chevron-left'
import ChevronRight from 'lucide-solid/icons/chevron-right'
import CircleStop from 'lucide-solid/icons/circle-stop'
import Copy from 'lucide-solid/icons/copy'
import Globe from 'lucide-solid/icons/globe'
import ImageUp from 'lucide-solid/icons/image-up'
import PanelLeft from 'lucide-solid/icons/panel-left'
import Pencil from 'lucide-solid/icons/pencil'
import Pin from 'lucide-solid/icons/pin'
import Plus from 'lucide-solid/icons/plus'
import RefreshCw from 'lucide-solid/icons/refresh-cw'
import Send from 'lucide-solid/icons/send'
import Settings from 'lucide-solid/icons/settings'
import Trash from 'lucide-solid/icons/trash'
import X from 'lucide-solid/icons/x'
import {
  AssistantJob,
  getAssistantLeaf,
  getAssistantPath,
  getAssistantVersions,
  sortPinned,
} from '/common/assistant'
import { AppSchema } from '/common/types'
import {
  getSearchModel,
  getSiteName,
  listSources,
  WebCitation,
  WebSource,
} from '/common/web-search'
import { presetStore, toastStore, userStore } from '/web/store'
import { assistantStore } from '/web/store/assistant'
import { ALLOWED_TYPES } from '/web/store/data/image'
import { getFileAsDataURL } from '/web/shared/FileInput'
import { getPresetOptions } from '/web/shared/adapter'
import { useMobileDetect } from '/web/shared/hooks'
import { resizeImage } from '/web/shared/image-resize'
import { copyText, setComponentPageTitle } from '/web/shared/util'
import Button from '/web/shared/Button'
import Modal, { ConfirmModal } from '/web/shared/Modal'
import { PresetSelect } from '/web/shared/PresetSelect'
import TextInput from '/web/shared/TextInput'
import { ChatTabs } from '../Character/ChatTabs'
import { renderAnswer } from './render'

const LAST_PRESET = 'agnai-assistant-preset'
const LAST_SEARCH = 'agnai-assistant-search'
const LAST_REASONING = 'agnai-assistant-reasoning'

const AssistantPage: Component = () => {
  const params = useParams()
  const nav = useNavigate()
  const { updateTitle } = setComponentPageTitle('AI Chat')

  const user = userStore((s) => ({ loggedIn: s.loggedIn, user: s.user }))
  const presets = presetStore((s) => ({ list: s.presets }))
  const state = assistantStore()

  // Used until the first message creates the conversation
  const [draft, setDraft] = createSignal<
    Pick<AppSchema.AssistantChat, 'presetId' | 'reasoning' | 'search' | 'systemPrompt'>
  >({
    presetId: localStorage.getItem(LAST_PRESET) || '',
    reasoning: localStorage.getItem(LAST_REASONING) === 'true',
    search: localStorage.getItem(LAST_SEARCH) === 'true',
    systemPrompt: '',
  })
  const [showList, setShowList] = createSignal(false)
  const [showSettings, setShowSettings] = createSignal(false)
  const [deleting, setDeleting] = createSignal('')
  const [deletingMessage, setDeletingMessage] = createSignal('')
  const [search, setSearch] = createSignal('')

  let scroller: HTMLDivElement | undefined
  let follow = true

  const chat = createMemo(() => state.chats.find((c) => c._id === params.id))
  const job = createMemo(() => (params.id ? state.jobs[params.id] : undefined))
  const error = createMemo(() => state.errors[params.id || ''])
  const path = createMemo(() =>
    params.id && state.loadedId === params.id
      ? getAssistantPath(state.messages, chat()?.leafId)
      : []
  )

  /** While an answer is written, everything after its question belongs to a previous version */
  const visible = createMemo(() => {
    const current = job()
    if (!current) return path()
    const until = getAssistantPath(state.messages, current.parent)
    return state.messages.some((msg) => msg._id === current.parent) ? until : path()
  })

  const visibleIds = createMemo(() => visible().map((msg) => msg._id))
  const messageMap = createMemo(() => new Map(state.messages.map((msg) => [msg._id, msg])))

  const options = createMemo(() => getPresetOptions(presets.list, { builtin: false }))
  const presetId = createMemo(() => {
    // A device that is used for the first time starts with the preset of the latest conversation
    const id = chat() ? chat()!.presetId : draft().presetId || state.chats[0]?.presetId
    if (id && presets.list.some((p) => p._id === id)) return id
    const fallback = user.user?.defaultPreset || ''
    if (presets.list.some((p) => p._id === fallback)) return fallback
    return chat() ? '' : presets.list[0]?._id || ''
  })
  const reasoning = createMemo(() => !!(chat() || draft()).reasoning)

  /** Search is only offered if the service of the chosen preset has it */
  const searchModel = createMemo(() =>
    getSearchModel(
      presets.list.find((p) => p._id === presetId()),
      user.user?.providers
    )
  )
  const searching = createMemo(() => !!searchModel() && !!(chat() || draft()).search)

  const chats = createMemo(() => {
    const text = search().trim().toLowerCase()
    const list = text ? state.chats.filter((c) => c.name.toLowerCase().includes(text)) : state.chats
    return sortPinned(list)
  })

  createEffect(() => updateTitle(chat()?.name || 'AI Chat'))

  onMount(() => {
    if (!user.loggedIn) return
    assistantStore.list()
    presetStore.getPresets()
  })

  createEffect(
    on(
      () => params.id,
      (id) => {
        if (!user.loggedIn) return
        follow = true
        setShowList(false)
        assistantStore.open(id || '', () => nav('/ai', { replace: true }))
      }
    )
  )

  // Stops refreshing a conversation that is no longer on screen
  onCleanup(() => assistantStore.open(''))

  // Deleted on another device
  createEffect(
    on(chat, (now, before) => {
      if (before && !now && before._id === params.id) nav('/ai', { replace: true })
    })
  )

  createEffect(
    on(
      () => [visibleIds().length, job()?.text, job()?.thoughts, error()],
      () => {
        if (!follow) return
        requestAnimationFrame(() => scroller?.scrollTo({ top: scroller.scrollHeight }))
      }
    )
  )

  const update = (next: Partial<ReturnType<typeof draft>>) => {
    if (next.presetId !== undefined) localStorage.setItem(LAST_PRESET, next.presetId)
    if (next.reasoning !== undefined) localStorage.setItem(LAST_REASONING, `${next.reasoning}`)
    if (next.search !== undefined) localStorage.setItem(LAST_SEARCH, `${next.search}`)
    setDraft({ ...draft(), ...next })
    if (chat()) assistantStore.update(chat()!._id, next)
  }

  const send = (text: string, images: string[], parent: string, onError?: () => void) => {
    follow = true
    if (params.id) {
      assistantStore.send(params.id, { text, images, parent }, onError)
      return
    }

    assistantStore.create({ ...draft(), presetId: presetId() }, (created) => {
      nav(`/ai/${created._id}`)
      assistantStore.send(created._id, { text, images, parent: '' }, onError)
    })
  }

  const leaf = () => path().slice(-1)[0]

  const selectVersion = (id: string) => {
    assistantStore.update(params.id!, { leafId: getAssistantLeaf(state.messages, id) })
  }

  /** The question was sent, but there is no answer */
  const unanswered = createMemo(() => {
    const last = leaf()
    return !job() && last?.role === 'user' ? last : undefined
  })

  return (
    <Show
      when={user.loggedIn}
      fallback={
        <div class="flex flex-col items-center gap-4 p-8 text-center">
          <div>Log in to use AI Chat. Conversations are saved to your account.</div>
          <A href="/login" class="link">
            Login
          </A>
        </div>
      }
    >
      <div class="flex h-full w-full flex-col px-2 pt-2">
        <ChatTabs active="assistant" />

        <div class="relative flex min-h-0 w-full flex-1 gap-4">
          <aside
            class="bg-900 absolute inset-y-0 left-0 z-20 w-72 max-w-[85%] flex-col gap-2 py-2 pr-2 lg:static lg:flex"
            classList={{ hidden: !showList(), flex: showList() }}
            data-ai-list
          >
            <Button onClick={() => (setShowList(false), nav('/ai'))} class="ai-new w-full">
              <Plus size={18} /> New chat
            </Button>
            <TextInput
              fieldName="aiSearch"
              placeholder="Search..."
              onKeyUp={(ev) => setSearch(ev.currentTarget.value)}
            />
            <div class="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
              <Show when={state.loaded && !chats().length}>
                <div class="text-600 p-2 text-sm">No conversations</div>
              </Show>
              <For each={chats()}>
                {(item) => (
                  <div
                    class="group flex items-center rounded-md hover:bg-[var(--bg-700)]"
                    classList={{ 'bg-[var(--bg-700)]': item._id === params.id }}
                  >
                    <A
                      href={`/ai/${item._id}`}
                      class="ellipsis min-w-0 flex-1 p-2 text-sm"
                      onClick={() => setShowList(false)}
                    >
                      {item.name || 'New chat'}
                    </A>
                    <button
                      class="icon-button p-2"
                      classList={{
                        'lg:opacity-0 lg:focus:opacity-100 lg:group-hover:opacity-100':
                          !item.pinned,
                      }}
                      aria-label={`${item.pinned ? 'Unpin' : 'Pin'} ${item.name || 'New chat'}`}
                      title={item.pinned ? 'Unpin' : 'Pin to the top'}
                      onClick={() => assistantStore.update(item._id, { pinned: !item.pinned })}
                    >
                      <Show when={item.pinned} fallback={<Pin size={16} />}>
                        <Pin size={16} class="fill-current text-[var(--hl-500)]" />
                      </Show>
                    </button>
                    <button
                      class="icon-button p-2 lg:opacity-0 lg:focus:opacity-100 lg:group-hover:opacity-100"
                      aria-label={`Delete ${item.name || 'New chat'}`}
                      onClick={() => setDeleting(item._id)}
                    >
                      <Trash size={16} />
                    </button>
                  </div>
                )}
              </For>
            </div>
          </aside>

          <Show when={showList()}>
            <div class="absolute inset-0 z-10 lg:hidden" onClick={() => setShowList(false)} />
          </Show>

          <section class="mx-auto flex min-w-0 max-w-4xl flex-1 flex-col">
            <div class="flex items-center gap-2 py-1">
              <button
                class="icon-button lg:hidden"
                aria-label="Show conversations"
                onClick={() => setShowList(true)}
              >
                <PanelLeft size={20} />
              </button>
              <div class="ellipsis min-w-0 flex-1 font-bold" data-ai-title>
                {chat()?.name || 'New chat'}
              </div>
              <button
                class="icon-button"
                aria-label="Conversation settings"
                onClick={() => setShowSettings(true)}
              >
                <Settings size={18} />
              </button>
              <button
                class="icon-button lg:hidden"
                aria-label="New chat"
                onClick={() => nav('/ai')}
              >
                <Plus size={20} />
              </button>
            </div>

            <div
              ref={scroller}
              class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto py-2 pr-1"
              data-ai-messages
              onScroll={(ev) => {
                const el = ev.currentTarget
                follow = el.scrollHeight - el.scrollTop - el.clientHeight < 60
              }}
            >
              <Show when={!params.id}>
                <div class="text-500 flex flex-1 items-center justify-center text-center text-2xl">
                  What can I help with?
                </div>
              </Show>

              <For each={visibleIds()}>
                {(id) => {
                  const msg = createMemo<AppSchema.AssistantMessage>(
                    (prev) => messageMap().get(id) ?? prev!
                  )
                  return (
                    <AssistantMessage
                      msg={msg()}
                      versions={getAssistantVersions(state.messages, msg())}
                      select={selectVersion}
                      last={leaf()?._id === id}
                      busy={!!job()}
                      edit={(text) => send(text, msg().images || [], msg().parent)}
                      regenerate={() => {
                        follow = true
                        assistantStore.regenerate(params.id!, msg().parent)
                      }}
                      continue={() => assistantStore.continue(params.id!, id)}
                      remove={() => setDeletingMessage(id)}
                      answered={messageMap().get(msg().parent)?.role === 'user'}
                    />
                  )
                }}
              </For>

              <Show when={job()}>{(current) => <PendingAnswer job={current()} />}</Show>

              <Show when={error()}>
                <div class="rounded-md border border-red-500 p-2 text-sm" role="alert">
                  {error()}
                </div>
              </Show>

              <Show when={unanswered()}>
                {(msg) => (
                  <div>
                    <Button
                      size="sm"
                      schema="secondary"
                      onClick={() => assistantStore.regenerate(params.id!, msg()._id)}
                    >
                      <RefreshCw size={16} /> Get an answer
                    </Button>
                  </div>
                )}
              </Show>
            </div>

            <Composer
              chatId={params.id || ''}
              busy={!!job()}
              reasoning={reasoning()}
              setReasoning={(reasoning) => update({ reasoning })}
              searchModel={searchModel()}
              search={searching()}
              setSearch={(search) => update({ search })}
              send={(text, images, onError) => send(text, images, leaf()?._id || '', onError)}
              ready={!params.id || state.loadedId === params.id}
              stop={() => assistantStore.stop(params.id!)}
            >
              <PresetSelect
                options={options()}
                selected={presetId()}
                setPresetId={(id) => update({ presetId: id })}
                downloadable={false}
                placeholder="Choose a preset"
              />
            </Composer>
          </section>
        </div>
      </div>

      <Show when={showSettings()}>
        <SettingsModal
          name={chat()?.name}
          systemPrompt={(chat() || draft()).systemPrompt || ''}
          close={() => setShowSettings(false)}
          save={(name, systemPrompt) => {
            update({ systemPrompt })
            if (chat() && name.trim() && name !== chat()!.name) {
              assistantStore.update(chat()!._id, { name: name.trim() })
            }
          }}
        />
      </Show>

      <ConfirmModal
        show={!!deleting()}
        close={() => setDeleting('')}
        confirm={() => {
          const id = deleting()
          setDeleting('')
          assistantStore.remove(id)
        }}
        message="Delete this conversation? This can't be undone."
      />

      <ConfirmModal
        show={!!deletingMessage()}
        close={() => setDeletingMessage('')}
        confirm={() => {
          const id = deletingMessage()
          setDeletingMessage('')
          if (params.id) assistantStore.removeMessage(params.id, id)
        }}
        message="Delete this message? The rest of the conversation stays. This can't be undone."
      />
    </Show>
  )
}

const AssistantMessage: Component<{
  msg: AppSchema.AssistantMessage
  versions: AppSchema.AssistantMessage[]
  select: (id: string) => void
  last: boolean
  busy: boolean
  edit: (text: string) => void
  regenerate: () => void
  continue: () => void
  remove: () => void
  /** The question of an answer may have been deleted */
  answered: boolean
}> = (props) => {
  const [editing, setEditing] = createSignal(false)
  const [text, setText] = createSignal('')
  const index = createMemo(() => props.versions.findIndex((v) => v._id === props.msg._id))
  const isUser = createMemo(() => props.msg.role === 'user')

  const copy = async () => {
    const { text, sources } = props.msg
    await copyText([text, listSources(sources)].filter((part) => part).join('\n\n'))
    toastStore.success('Copied')
  }

  const submit = () => {
    const next = text().trim()
    if (!next) return
    setEditing(false)
    props.edit(next)
  }

  return (
    <div
      class="flex w-full flex-col gap-1"
      classList={{ 'items-end': isUser() }}
      data-ai-role={props.msg.role}
    >
      <Switch>
        <Match when={editing()}>
          <div class="flex w-full flex-col gap-2">
            <textarea
              class="ai-edit w-full rounded-md bg-[var(--bg-800)] p-2 outline-none"
              rows={Math.min(12, text().split('\n').length + 1)}
              value={text()}
              onInput={(ev) => setText(ev.currentTarget.value)}
            />
            <div class="flex justify-end gap-2">
              <Button size="sm" schema="secondary" onClick={() => setEditing(false)}>
                Cancel
              </Button>
              <Button size="sm" onClick={submit} disabled={props.busy || !text().trim()}>
                Send
              </Button>
            </div>
          </div>
        </Match>

        <Match when={isUser()}>
          <div class="max-w-[85%] rounded-2xl bg-[var(--bg-700)] px-4 py-2">
            <For each={props.msg.images}>
              {(image) => <img src={image} class="my-1 max-h-60 rounded-md" alt="Attached" />}
            </For>
            <div class="ai-text whitespace-pre-wrap break-words">{props.msg.text}</div>
          </div>
        </Match>

        <Match when>
          <Answer
            text={props.msg.text}
            thoughts={props.msg.thoughts}
            sources={props.msg.sources}
            citations={props.msg.citations}
          />
        </Match>
      </Switch>

      <Show when={!editing()}>
        <div class="text-600 flex items-center gap-3 text-xs">
          <Show when={props.versions.length > 1}>
            <div class="flex items-center" data-ai-versions>
              <button
                class="icon-button"
                aria-label="Previous version"
                disabled={props.busy || index() <= 0}
                onClick={() => props.select(props.versions[index() - 1]._id)}
              >
                <ChevronLeft size={16} />
              </button>
              {index() + 1} / {props.versions.length}
              <button
                class="icon-button"
                aria-label="Next version"
                disabled={props.busy || index() >= props.versions.length - 1}
                onClick={() => props.select(props.versions[index() + 1]._id)}
              >
                <ChevronRight size={16} />
              </button>
            </div>
          </Show>
          <button class="icon-button" aria-label="Copy message" onClick={copy}>
            <Copy size={15} />
          </button>
          <Show
            when={isUser()}
            fallback={
              <button
                class="icon-button"
                aria-label="Regenerate"
                disabled={props.busy || !props.answered}
                onClick={props.regenerate}
              >
                <RefreshCw size={15} />
              </button>
            }
          >
            <button
              class="icon-button"
              aria-label="Edit message"
              disabled={props.busy}
              onClick={() => (setText(props.msg.text), setEditing(true))}
            >
              <Pencil size={15} />
            </button>
          </Show>
          <button
            class="icon-button"
            aria-label="Delete message"
            disabled={props.busy}
            onClick={props.remove}
          >
            <Trash size={15} />
          </button>
          <Show when={props.msg.model}>
            <span class="ellipsis max-w-[200px]">{props.msg.model}</span>
          </Show>
        </div>
      </Show>

      <Show when={props.last && !props.busy && !isUser() && props.msg.incomplete}>
        <div>
          <Button size="sm" schema="secondary" onClick={props.continue}>
            Continue writing
          </Button>
        </div>
      </Show>
    </div>
  )
}

const PendingAnswer: Component<{ job: AssistantJob }> = (props) => (
  <div class="flex w-full flex-col gap-1" data-ai-pending>
    <Answer text={props.job.text} thoughts={props.job.thoughts} pending />
    <Show when={props.job.status}>
      <div class="text-600 flex items-center gap-2 text-sm" data-ai-status>
        <Globe size={15} class="shrink-0" />
        <span class="ellipsis">{props.job.status}</span>
      </div>
    </Show>
    <span class="flex h-6 w-12 items-center justify-center">
      <span class="dot-flashing bg-[var(--hl-700)]"></span>
    </span>
  </div>
)

const Answer: Component<{
  text: string
  thoughts?: string
  sources?: WebSource[]
  citations?: WebCitation[]
  pending?: boolean
}> = (props) => {
  const html = createMemo(() => renderAnswer(props.text, props.sources, props.citations))

  const onClick = async (ev: MouseEvent) => {
    const button = (ev.target as HTMLElement).closest('.ai-code-copy')
    if (!button) return
    await copyText(button.parentElement?.querySelector('pre')?.innerText || '')
    toastStore.success('Copied')
  }

  return (
    <div class="ai-answer w-full min-w-0 break-words" onClick={onClick}>
      <Show when={props.thoughts}>
        <details class="text-600 mb-2 text-sm">
          <summary class="cursor-pointer">
            {props.pending && !props.text ? 'Thinking...' : 'Thoughts'}
          </summary>
          <div class="mt-1 whitespace-pre-wrap border-l-2 border-[var(--bg-600)] pl-3">
            {props.thoughts}
          </div>
        </details>
      </Show>
      <div class="rendered-markdown" innerHTML={html()} />
      <Show when={props.sources?.length}>
        <div class="mt-2 text-sm" data-ai-sources>
          <div class="text-600">{props.citations?.length ? 'Sources' : 'Pages found'}</div>
          <For each={props.sources}>
            {(source, i) => (
              <div class="flex min-w-0 gap-2">
                <span class="text-600 shrink-0">{i() + 1}.</span>
                <a
                  href={source.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  class="ellipsis min-w-0"
                  title={source.url}
                >
                  {source.title}
                </a>
                <span class="text-600 max-w-[40%] shrink-0 truncate">
                  {getSiteName(source.url)}
                </span>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  )
}

const Composer: Component<{
  chatId: string
  busy: boolean
  ready: boolean
  reasoning: boolean
  setReasoning: (value: boolean) => void
  /** The model that answers when search is on, if the service has web search */
  searchModel?: string
  search: boolean
  setSearch: (value: boolean) => void
  send: (text: string, images: string[], onError: () => void) => void
  stop: () => void
  children: any
}> = (props) => {
  let input: HTMLTextAreaElement | undefined
  let picker: HTMLInputElement | undefined

  const mobile = useMobileDetect()
  const ui = userStore((s) => ({ sendOnEnter: s.ui.mobileSendOnEnter }))
  const [text, setText] = createSignal('')
  const [images, setImages] = createSignal<string[]>([])

  const resize = () => {
    if (!input) return
    input.style.height = 'auto'
    input.style.height = `${Math.min(input.scrollHeight, 200)}px`
  }

  createEffect(on(text, resize))

  const submit = () => {
    if (props.busy || !props.ready) return
    const sent = { text: text().trim(), images: images() }
    if (!sent.text && !sent.images.length) return

    setText('')
    setImages([])
    props.send(sent.text, sent.images, () => {
      // Never lose what was typed
      if (!text()) setText(sent.text)
      if (!images().length) setImages(sent.images)
    })
  }

  const attach = async (files: File[]) => {
    for (const file of files) {
      const ext = file.name.split('.').pop()?.toLowerCase() || ''
      if (!ALLOWED_TYPES.has(ext)) {
        toastStore.warn('Only images can be attached')
        continue
      }
      try {
        const data = await getFileAsDataURL(file)
        const resized = await resizeImage(data, { type: 'fit', max: 1024 })
        setImages((prev) => prev.concat(resized.content))
      } catch (ex: any) {
        toastStore.error(`Could not attach ${file.name}: ${ex?.message || ex}`)
      }
    }
  }

  return (
    <div class="mb-2 mt-1 flex flex-col gap-2 rounded-2xl bg-[var(--bg-800)] p-2">
      <Show when={images().length}>
        <div class="flex flex-wrap gap-2">
          <For each={images()}>
            {(image, i) => (
              <div class="relative">
                <img src={image} class="h-16 rounded-md" alt="Attached" />
                <button
                  class="absolute right-0 top-0 rounded-full bg-[var(--bg-900)]"
                  aria-label="Remove image"
                  onClick={() => setImages(images().filter((_, pos) => pos !== i()))}
                >
                  <X size={16} />
                </button>
              </div>
            )}
          </For>
        </div>
      </Show>

      <textarea
        ref={input}
        class="ai-input w-full resize-none bg-transparent px-2 py-1 outline-none"
        rows={1}
        placeholder="Send a message..."
        aria-label="Message"
        value={text()}
        onInput={(ev) => setText(ev.currentTarget.value)}
        onKeyDown={(ev) => {
          if (ev.key !== 'Enter' || ev.shiftKey || ev.isComposing) return
          if (mobile() && !ui.sendOnEnter) return
          ev.preventDefault()
          submit()
        }}
        onPaste={(ev) => {
          const files = Array.from(ev.clipboardData?.files || [])
          if (!files.length) return
          ev.preventDefault()
          attach(files)
        }}
      />

      <div class="flex flex-wrap items-center gap-2">
        {props.children}
        <Button
          size="sm"
          schema={props.reasoning ? 'primary' : 'secondary'}
          class="ai-think"
          onClick={() => props.setReasoning(!props.reasoning)}
        >
          <Brain size={16} /> Think
        </Button>
        <Show when={props.searchModel}>
          <span title={`Looks things up on the web. ${props.searchModel} answers while this is on`}>
            <Button
              size="sm"
              schema={props.search ? 'primary' : 'secondary'}
              class="ai-search"
              onClick={() => props.setSearch(!props.search)}
            >
              <Globe size={16} /> Search
            </Button>
          </span>
        </Show>
        <input
          ref={picker}
          type="file"
          class="hidden"
          accept="image/jpg,image/png,image/jpeg,image/webp"
          multiple
          onChange={(ev) => {
            attach(Array.from(ev.currentTarget.files || []))
            ev.currentTarget.value = ''
          }}
        />
        <button class="icon-button" aria-label="Attach image" onClick={() => picker?.click()}>
          <ImageUp size={18} />
        </button>
        <div class="flex-1" />
        <Show
          when={props.busy}
          fallback={
            <button
              class="icon-button p-1"
              aria-label="Send"
              disabled={!props.ready || (!text().trim() && !images().length)}
              onClick={submit}
            >
              <Send size={20} />
            </button>
          }
        >
          <button class="icon-button p-1" aria-label="Stop" onClick={props.stop}>
            <CircleStop size={22} />
          </button>
        </Show>
      </div>
    </div>
  )
}

const SettingsModal: Component<{
  name?: string
  systemPrompt: string
  close: () => void
  save: (name: string, systemPrompt: string) => void
}> = (props) => {
  const [name, setName] = createSignal(props.name || '')
  const [prompt, setPrompt] = createSignal(props.systemPrompt)

  return (
    <Modal
      show
      title="Conversation settings"
      close={props.close}
      footer={
        <>
          <Button schema="secondary" onClick={props.close}>
            Cancel
          </Button>
          <Button onClick={() => (props.save(name(), prompt()), props.close())}>Save</Button>
        </>
      }
    >
      <div class="flex flex-col gap-4">
        <Show when={props.name !== undefined}>
          <TextInput
            fieldName="aiName"
            label="Name"
            value={name()}
            onChange={(ev) => setName(ev.currentTarget.value)}
          />
        </Show>
        <TextInput
          fieldName="aiPrompt"
          isMultiline
          label="Instructions (optional)"
          helperText="Sent to the AI before this conversation, for example: Answer briefly, in Polish."
          class="min-h-[120px]"
          value={prompt()}
          onChange={(ev) => setPrompt(ev.currentTarget.value)}
        />
      </div>
    </Modal>
  )
}

export default AssistantPage
