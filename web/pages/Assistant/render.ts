import Purify from 'dompurify'
import showdown from 'showdown'
import { CITATION_MARK, markCitations, WebCitation, WebSource } from '/common/web-search'

/** The converter of the roleplay chats changes quotes and `||text||`, which would damage code and tables */
const converter = new showdown.Converter({
  simpleLineBreaks: true,
  tables: true,
  strikethrough: true,
  tasklists: true,
  literalMidWordUnderscores: true,
  disableForced4SpacesIndentedSublists: true,
  noHeaderId: true,
})

export function renderAnswer(
  text: string,
  sources: WebSource[] = [],
  citations: WebCitation[] = []
) {
  const marked = markCitations(text, citations)
  const html = Purify.sanitize(converter.makeHtml(marked).replace(/&amp;nbsp;/g, '&nbsp;'), {
    // Answers come from outside, and must not be able to load anything or imitate the app
    FORBID_TAGS: ['style', 'form', 'input', 'button', 'img', 'video', 'audio', 'svg'],
    FORBID_ATTR: ['style', 'class', 'id'],
  })

  const template = document.createElement('template')
  template.innerHTML = html

  for (const link of template.content.querySelectorAll('a')) {
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
  }

  if (citations.length) addCitations(template.content, sources)

  for (const pre of template.content.querySelectorAll('pre')) {
    const box = document.createElement('div')
    box.className = 'ai-code'
    pre.replaceWith(box)

    const copy = document.createElement('button')
    copy.type = 'button'
    copy.className = 'ai-code-copy'
    copy.textContent = 'Copy'
    box.append(copy, pre)
  }

  for (const table of template.content.querySelectorAll('table')) {
    const box = document.createElement('div')
    box.className = 'ai-table'
    table.replaceWith(box)
    box.append(table)
  }

  return template.innerHTML
}

function addCitations(root: DocumentFragment, sources: WebSource[]) {
  for (const link of root.querySelectorAll('a')) {
    const href = link.getAttribute('href') || ''
    link.setAttribute('href', href.replace(/%EE%80%80\d+%EE%80%81|\ue000\d+\ue001/gi, ''))
  }

  const nodes: Text[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) nodes.push(walker.currentNode as Text)

  for (const node of nodes) {
    const parts = node.data.split(CITATION_MARK)
    if (parts.length === 1) continue

    // Code is meant to be copied, and a link can't contain another one
    const plain = !!node.parentElement?.closest('code, pre, a')
    const next: Array<string | Node> = parts.map((part, i) => {
      if (i % 2 === 0) return part
      const source = sources[+part]
      if (plain || !source) return ''

      const link = document.createElement('a')
      link.href = source.url
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      link.title = source.title
      link.className = 'ai-cite'
      link.textContent = `${+part + 1}`
      return link
    })
    node.replaceWith(...next)
  }
}
