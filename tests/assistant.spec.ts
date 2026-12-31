import './init'
import { expect } from 'chai'
import {
  getAssistantLeaf,
  getAssistantPath,
  getAssistantVersions,
  isHostedUrl,
  sortPinned,
  withoutAssistantMessage,
  splitThoughts,
  toAssistantPayload,
  toAssistantTitle,
} from '/common/assistant'
import { ensureHint } from '/common/prompt'

const msg = (_id: string, parent: string, role: 'user' | 'assistant', time: number) => ({
  _id,
  parent,
  role,
  createdAt: `2026-01-01T00:00:0${time}Z`,
})

// The first question was edited, and its first version was answered twice
const messages = [
  msg('q1', '', 'user', 1),
  msg('a1', 'q1', 'assistant', 2),
  msg('a2', 'q1', 'assistant', 3),
  msg('q2', 'a1', 'user', 4),
  msg('q1b', '', 'user', 5),
]

describe('AI Chat', () => {
  it('will follow the selected version', () => {
    const path = (leaf?: string) => getAssistantPath(messages, leaf).map((m) => m._id)
    expect(path('q2')).to.deep.equal(['q1', 'a1', 'q2'])
    expect(path('a2')).to.deep.equal(['q1', 'a2'])
    expect(path('missing')).to.deep.equal(['q1b'])
    expect(getAssistantPath([], '')).to.deep.equal([])
  })

  it('will find versions and the end of a conversation', () => {
    const versions = getAssistantVersions(messages, messages[2]).map((m) => m._id)
    expect(versions).to.deep.equal(['a1', 'a2'])
    expect(getAssistantVersions(messages, messages[4]).map((m) => m._id)).to.deep.equal([
      'q1',
      'q1b',
    ])
    expect(getAssistantLeaf(messages, 'a1')).to.equal('q2')
    expect(getAssistantLeaf(messages, 'q1b')).to.equal('q1b')
  })

  it('will separate thoughts, also while they are being written', () => {
    expect(splitThoughts('<think>hmm')).to.deep.equal({ text: '', thoughts: 'hmm' })
    expect(splitThoughts('<think>hmm</think>\n\nHi')).to.deep.equal({ text: 'Hi', thoughts: 'hmm' })
    expect(splitThoughts('Use <think> tags')).to.deep.equal({
      text: 'Use <think> tags',
      thoughts: '',
    })
  })

  it('will leave out the oldest messages, but never the question', () => {
    const path = [
      { role: 'user' as const, text: 'a'.repeat(300) },
      { role: 'assistant' as const, text: 'b'.repeat(300) },
      { role: 'user' as const, text: 'c'.repeat(300) },
    ]
    const roles = (maxTokens: number) =>
      toAssistantPayload(path, { systemPrompt: 'Hi', maxTokens }).map((m) => m.role)
    expect(roles(1000)).to.deep.equal(['system', 'user', 'assistant', 'user'])
    expect(roles(250)).to.deep.equal(['system', 'user'])
    expect(roles(10)).to.deep.equal(['system', 'user'])
  })

  it('will delete one message and keep the rest', () => {
    const m = (_id: string, parent: string, role: 'user' | 'assistant') => ({
      _id,
      parent,
      role,
      createdAt: _id.slice(-1),
    })
    const list = [
      m('q1', '', 'user'),
      m('a2', 'q1', 'assistant'),
      m('q3', 'a2', 'user'),
      m('a4', 'q3', 'assistant'),
    ]
    const run = (messages: typeof list, id: string, leaf: string) => {
      const next = withoutAssistantMessage(messages, id, leaf)
      return getAssistantPath(next.messages, next.leafId).map((msg) => msg._id)
    }
    expect(run(list, 'q1', 'a4')).to.deep.equal(['a2', 'q3', 'a4'])
    expect(run(list, 'a2', 'a4')).to.deep.equal(['q1', 'q3', 'a4'])
    expect(run(list, 'a4', 'a4')).to.deep.equal(['q1', 'a2', 'q3'])
    expect(run(list.slice(0, 1), 'q1', 'q1')).to.deep.equal([])

    // Another version of the answer takes its place
    const versions = list.concat(m('a5', 'q1', 'assistant'))
    expect(run(versions, 'a2', 'a4')).to.deep.equal(['q1', 'a5', 'q3', 'a4'])
    expect(run(versions, 'a5', 'a5')).to.deep.equal(['q1', 'a2', 'q3', 'a4'])

    // Another version of the question shows its own answer
    const edited = list.concat(m('q6', '', 'user'), m('a7', 'q6', 'assistant'))
    expect(run(edited, 'q6', 'a7')).to.deep.equal(['q1', 'a2', 'q3', 'a4'])
    expect(run(edited, 'q1', 'a4')).to.deep.equal(['q6', 'a7'])
  })

  it('will send valid messages after some were deleted', () => {
    const path = [
      { role: 'assistant' as const, text: 'A' },
      { role: 'user' as const, text: 'B' },
      { role: 'user' as const, text: 'C', images: ['data:image/png;base64,AA'] },
    ]
    const messages = toAssistantPayload(path, { maxTokens: 9000 })
    expect(messages.map((msg) => msg.role)).to.deep.equal(['user', 'assistant', 'user'])
    expect(messages[2].content[0].text).to.equal('B\n\nC')
    expect(messages[2].content).to.have.length(2)
  })

  it('will list pinned conversations first', () => {
    const list = [
      { id: 1 },
      { id: 2, pinned: true },
      { id: 3, pinned: false },
      { id: 4, pinned: true },
    ]
    expect(sortPinned(list).map((chat) => chat.id)).to.deep.equal([2, 4, 1, 3])
  })

  it('will create titles', () => {
    expect(toAssistantTitle('  Hello   there \nmore')).to.equal('Hello there')
    expect(toAssistantTitle('x'.repeat(100))).to.have.length(60)
  })

  it('will tell services on the internet from local programs', () => {
    const hosted = ['https://api.example.com/v1', 'api.deepseek.com', 'http://172.32.0.1:80']
    const local = [
      'http://127.0.0.1:5001',
      'http://192.168.1.5',
      'localhost:1234',
      'http://pc.lan',
      '',
    ]
    expect(hosted.map(isHostedUrl)).to.deep.equal([true, true, true])
    expect(local.map(isHostedUrl)).to.deep.equal([false, false, false, false, false])
  })
})

describe('Response hint', () => {
  const hint = '{{#if vars.hint}}(Hint: {{vars.hint}}){{/if}}'

  it('will be added after the conversation when a template does not mention it', () => {
    expect(ensureHint('A\n{{history}}\n{{post}}', 'x')).to.equal(
      `A\n{{history}}\n${hint}\n{{post}}`
    )
    expect(ensureHint('{{#each msg}}<b>{{.msg}}</b>\n{{/each}}\n{{post}}', 'x')).to.equal(
      `{{#each msg}}<b>{{.msg}}</b>\n{{/each}}\n${hint}\n{{post}}`
    )
  })

  it('will not change other templates', () => {
    expect(ensureHint('{{history}}\n{{post}}', '')).to.equal('{{history}}\n{{post}}')
    expect(ensureHint(`{{history}} ${hint}`, 'x')).to.equal(`{{history}} ${hint}`)
  })
})
