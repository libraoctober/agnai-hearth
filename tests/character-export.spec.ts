import './init'
import { expect } from 'chai'
import { exportPortableCharacter, splitPortableCharacter } from '/common/characters'
import { AppSchema } from '/common/types'

const char: AppSchema.Character = {
  _id: 'char-1',
  kind: 'character',
  userId: 'user-1',
  createdAt: '2027-01-01T00:00:00.000Z',
  updatedAt: '2027-01-01T00:00:00.000Z',
  name: 'Robot',
  description: 'My notes',
  persona: { kind: 'attributes', attributes: { species: ['robot'] } },
  greeting: 'Beep! Zażółć 🤖',
  alternateGreetings: ['Boop!'],
  sampleChat: '{{char}}: Hi',
  scenario: 'A cafe',
  appearance: 'metal',
  prefill: 'Sure:',
  folder: '/Robots',
  extensions: { custom: { a: 1 } },
}

describe('Character export', () => {
  it('will contain the greeting for Agnaistic and for other applications', () => {
    const json = JSON.parse(JSON.stringify(exportPortableCharacter(char)))
    expect(json.greeting).to.equal(char.greeting)
    expect(json.first_mes).to.equal(char.greeting)
    expect(json.spec).to.equal('chara_card_v2')
    expect(json.data.first_mes).to.equal(char.greeting)
    expect(json.data.alternate_greetings).to.deep.equal(['Boop!'])
    expect(json.data.description).to.equal('Name: Robot\nspecies: robot')
    expect(json.data.creator_notes).to.equal('My notes')
  })

  it('will keep every field', () => {
    const { _id, ...expected } = char
    const json = JSON.parse(
      JSON.stringify(exportPortableCharacter({ ...char, __type: 'list_character' } as any))
    )
    const { native, card } = splitPortableCharacter(json)
    expect(native).to.deep.equal(expected)
    expect(card?.data.name).to.equal('Robot')
  })

  it('will read files without a card', () => {
    const { _id, ...native } = char
    expect(splitPortableCharacter(native)).to.deep.equal({ native, card: undefined })
  })
})
