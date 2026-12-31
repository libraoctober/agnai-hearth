import { expect } from 'chai'
import { toAssistantPayload } from '../common/assistant'
import { createSearchTracker, getSearchModel, markCitations } from '../common/web-search'

const chunk = (choice: any) => ({ choices: [{ index: 0, delta: {}, ...choice }] })
const cite = (url: string, end: number) => ({
  type: 'url_citation',
  url_citation: { url, title: url, start_index: 0, end_index: end },
})

describe('Web search', () => {
  it('will only be offered for DeepSeek', () => {
    const base = { service: 'kobold' as const, thirdPartyFormat: 'openai-chatv2' as const }
    const url = 'https://api.deepseek.com/v1'
    const model = (thirdPartyUrl: string, thirdPartyModel: string) =>
      getSearchModel({ ...base, thirdPartyUrl, thirdPartyModel })

    expect(model(url, 'deepseek-v4-pro')).to.equal('deepseek-flash')
    expect(model(url, 'deepseek-flash')).to.equal('deepseek-flash')
    expect(model('https://api.deepseek.com.example.org/v1', 'deepseek-flash')).to.equal(undefined)
    expect(model('http://192.168.1.5:5000/v1', 'deepseek-flash')).to.equal(undefined)
  })

  it('will collect sources and citations', () => {
    const search = createSearchTracker()
    const action = { type: 'search', queries: ['kettle'] }
    const event = (props: any) => chunk({ server_tool_event: { step: 0, call: 0, ...props } })
    expect(search.update(event({ type: 'call_started', action }))).to.equal('Searching for kettle')
    const sources = [
      { type: 'url', url: 'https://shop.example/a', title: 'Kettle A' },
      { type: 'url', url: 'javascript:alert(1)', title: 'Bad' },
      { type: 'url', url: 'https://www.shop.example/b' },
    ]
    expect(search.update(event({ type: 'call_completed', sources }))).to.equal('')
    expect(search.result()?.sources).to.deep.equal([
      { url: 'https://shop.example/a', title: 'Kettle A' },
      { url: 'https://www.shop.example/b', title: 'shop.example' },
    ])

    const annotations = [
      cite('https://www.shop.example/b', 9),
      cite('https://shop.example/a', 4),
      cite('javascript:alert(1)', 4),
    ]
    search.update(chunk({ delta: { annotations } }))
    const result = search.result()!
    expect(result.sources.map((s) => s.title)).to.deep.equal(['Kettle A', 'shop.example'])
    expect(result.citations).to.deep.equal([
      { source: 0, end: 4 },
      { source: 1, end: 9 },
    ])
  })

  it('will mark citations without breaking the text', () => {
    // Emoji count as one character
    expect(markCitations('😀 ok. b', [{ source: 0, end: 5 }])).to.equal('😀 ok.\ue0000\ue001 b')
    expect(markCitations('| a |\n', [{ source: 1, end: 6 }])).to.equal('| a\ue0001\ue001 |\n')
    expect(markCitations('a', [])).to.equal('a')
  })

  it('will give links to the model for the next question', () => {
    const sources = [{ url: 'https://shop.example/a', title: 'Kettle A' }]
    const path = [
      { role: 'user' as const, text: 'Find one' },
      { role: 'assistant' as const, text: 'Here.', sources },
      { role: 'user' as const, text: 'Cheaper?' },
    ]
    const messages = toAssistantPayload(path, { maxTokens: 1000 })
    expect(messages[1].content).to.contain('1. Kettle A - https://shop.example/a')
  })
})
