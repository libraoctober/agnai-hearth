import { getPresetConnection } from './providers'
import type { AppSchema } from './types/schema'

export type WebSource = { url: string; title: string }

/** `end` is the position in the text where the source is used, in characters (not UTF-16 units) */
export type WebCitation = { source: number; end: number }

export type WebSearchResult = {
  sources: WebSource[]
  citations: WebCitation[]
}

/** The only DeepSeek model with web search. Its price is lower than the price of the Pro model */
const SEARCH_MODEL = 'deepseek-flash'
const DEEPSEEK_HOST = 'api.deepseek.com'
export const DEEPSEEK_SEARCH_URL = `https://${DEEPSEEK_HOST}/chat/completions`

/** Shown if the answer does not tell which pages it used */
const MAX_UNCITED = 6

type Preset = Partial<AppSchema.UserGenPreset>

/** The model that answers when search is on. Undefined if the service of the preset has no web search */
export function getSearchModel(preset: Preset | undefined, providers?: AppSchema.Provider[]) {
  if (!preset) return
  const conn = getPresetConnection(preset, providers)
  if (!`${conn.format || ''}`.startsWith('openai-chat')) return
  try {
    const url = conn.preset.thirdPartyUrl || conn.url || ''
    if (new URL(url).hostname !== DEEPSEEK_HOST) return
  } catch (ex) {
    return
  }

  const model = conn.preset.thirdPartyModel || ''
  return /^deepseek-(v4-)?flash/.test(model) ? model : SEARCH_MODEL
}

export function withModel(preset: Preset, model: string): Preset {
  const id = preset.providerId
  return {
    ...preset,
    thirdPartyModel: model,
    providerModels: id ? { ...preset.providerModels, [id]: model } : preset.providerModels,
  }
}

/** Collects what the service sends about its searches while it is writing an answer */
export function createSearchTracker() {
  const found = new Map<string, string>()
  const cited: Array<{ url: string; title: string; end: number }> = []

  const add = (item: any) => {
    const url = toWebUrl(item?.url)
    if (url && (!found.has(url) || item.title)) found.set(url, `${item.title || ''}`)
  }

  return {
    /** Returns what the service is doing now, if that has changed */
    update(json: any): string | undefined {
      const choice = json?.choices?.[0]
      const delta = choice?.delta || choice?.message
      const event = choice?.server_tool_event

      for (const step of delta?.server_tool_calls || []) {
        for (const call of step?.calls || []) [...(call?.sources || []), call?.page].forEach(add)
      }

      for (const item of delta?.annotations || []) {
        const cite = item?.url_citation
        const url = toWebUrl(cite?.url)
        if (!url || typeof cite.end_index !== 'number') continue
        cited.push({ url, title: `${cite.title || ''}`, end: cite.end_index })
      }

      if (event?.type === 'call_started') return describe(event.action)
      if (event?.type === 'call_completed') {
        ;[...(event.sources || []), event.page].forEach(add)
        return ''
      }
    },

    result(): WebSearchResult | undefined {
      const sources: WebSource[] = []
      const index = (url: string, title: string) => {
        const pos = sources.findIndex((source) => source.url === url)
        return pos >= 0
          ? pos
          : sources.push({ url, title: toTitle(url, found.get(url) || title) }) - 1
      }

      const citations = cited
        .sort((l, r) => l.end - r.end)
        .map(({ url, title, end }) => ({ source: index(url, title), end }))

      if (!citations.length) {
        for (const [url, title] of [...found].slice(0, MAX_UNCITED)) index(url, title)
      }
      return sources.length ? { sources, citations } : undefined
    },
  }
}

function describe(action: any) {
  const queries = (action?.queries || []).filter((text: any) => typeof text === 'string')
  if (queries.length) return `Searching for ${queries.join(', ')}`
  const url = toWebUrl(action?.url)
  return url ? `Reading ${getSiteName(url)}` : 'Searching the web'
}

function toTitle(url: string, title: string) {
  const text = title.replace(/\s+/g, ' ').trim()
  return !text || text === url ? getSiteName(url) : text
}

export function getSiteName(url: string) {
  return new URL(url).hostname.replace(/^www\./, '')
}

/** Only links to websites are kept. They come from outside, and could be anything */
function toWebUrl(value: any) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined
  } catch (ex) {
    return
  }
}

const OPEN = '\ue000'
const CLOSE = '\ue001'
export const CITATION_MARK = /\ue000(\d+)\ue001/g

/** Adds marks to the text, which survive the conversion to HTML and are replaced with links afterwards */
export function markCitations(text: string, citations: WebCitation[] = []) {
  if (!citations.length) return text
  const chars = Array.from(text.replace(/[\ue000\ue001]/g, ' '))

  const marks = new Map<number, Set<number>>()
  for (const { source, end } of citations) {
    let pos = Math.min(Math.max(end, 0), chars.length)
    // A mark after the end of a line or table row would change the structure of the text
    while (pos > 0 && /[\s|]/.test(chars[pos - 1])) pos--
    if (!marks.has(pos)) marks.set(pos, new Set())
    marks.get(pos)!.add(source)
  }

  for (const [pos, sources] of [...marks].sort((l, r) => r[0] - l[0])) {
    chars.splice(pos, 0, ...[...sources].map((source) => `${OPEN}${source}${CLOSE}`))
  }
  return chars.join('')
}

/** The model needs the links for questions like "which of these is cheaper?" */
export function listSources(sources?: WebSource[]) {
  if (!sources?.length) return ''
  return `Sources:\n${sources.map((s, i) => `${i + 1}. ${s.title} - ${s.url}`).join('\n')}`
}
