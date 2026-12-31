import './init'
import { expect } from 'chai'
import {
  flattenFolders,
  getFolderMoves,
  matchFolderPath,
  toFolderKey,
  toFolderPath,
  toFolderTree,
} from '/common/folders'

const items = [
  { _id: '1', folder: '/Marvel/X-Men' },
  { _id: '2', folder: '/marvel' },
  { _id: '3', folder: '/Marvelous' },
  { _id: '4', folder: 'Wiedźmin' },
  { _id: '5' },
]

describe('Character folders', () => {
  it('will normalize paths without changing names', () => {
    expect(toFolderPath(' Marvel / X-Men  Evolution/ ')).to.equal('/Marvel/X-Men Evolution')
    expect(toFolderPath('')).to.equal('/')
    expect(toFolderKey('Wiedźmin')).to.equal('/wiedźmin/')
    expect(toFolderKey(undefined)).to.equal('/')
  })

  it('will ignore case and create parents', () => {
    const tree = toFolderTree(items)
    const names = flattenFolders(tree).map((f) => `${f.path}:${f.list.length}`)
    expect(names).to.deep.equal([
      '/:1',
      '/Marvel:1',
      '/Marvel/X-Men:1',
      '/Marvelous:1',
      '/Wiedźmin:1',
    ])
    expect(matchFolderPath(tree, 'MARVEL/x-men/New')).to.equal('/Marvel/X-Men/New')
  })

  it('will keep folders of characters that are filtered out', () => {
    const tree = toFolderTree(items, (item) => item._id === '1')
    expect(tree['/wiedźmin/'].list.length).to.equal(0)
  })

  it('will move sub-folders, but not folders with a similar name', () => {
    expect(getFolderMoves(items, '/Marvel', 'Comics/Marvel')).to.deep.equal({
      '/Comics/Marvel/X-Men': ['1'],
      '/Comics/Marvel': ['2'],
    })
    expect(getFolderMoves(items, '/Marvel', '/')).to.deep.equal({ '/X-Men': ['1'], '/': ['2'] })
    expect(getFolderMoves(items, '/', 'All')).to.deep.equal({})
  })
})
