import './init'
import { expect } from 'chai'
import { Database, decode, encode } from '/srv/db/sqlite'

describe('SQLite database', () => {
  let db: Database
  let coll: ReturnType<Database['raw']>

  beforeEach(async () => {
    db = new Database(':memory:')
    coll = db.raw('chat')
    await coll.createIndex({ userId: 1 }, { name: 'chat_userId' })
    await coll.insertMany([
      { _id: '1', userId: 'a', name: 'One', count: 3, tags: ['x', 'y'], nested: { ok: true } },
      { _id: '2', userId: 'a', name: 'Two', count: 1, tags: [] },
      { _id: '3', userId: 'b', name: 'Wiedźmin\'s "quotes"', count: 2 },
    ])
  })

  afterEach(() => db.close())

  const ids = async (filter: any) => (await coll.find(filter).toArray()).map((doc) => doc._id)

  it('will find documents using the operators that the server uses', async () => {
    expect(await ids({})).to.deep.equal(['1', '2', '3'])
    expect(await ids({ _id: '2', userId: 'b' })).to.deep.equal([])
    expect(await ids({ userId: { $in: ['b', 'c'] } })).to.deep.equal(['3'])
    expect(await ids({ $or: [{ _id: '1' }, { count: 2 }] })).to.deep.equal(['1', '3'])
    expect(await ids({ count: { $gt: 1, $lt: 3 } })).to.deep.equal(['3'])
    expect(await ids({ tags: 'y' })).to.deep.equal(['1'])
    expect(await ids({ tags: { $exists: false } })).to.deep.equal(['3'])
    expect(await ids({ 'nested.ok': true })).to.deep.equal(['1'])
    expect(await ids({ userId: 'a', name: undefined })).to.deep.equal(['1', '2'])
    expect(await ids({ userId: "' OR 1=1 --" })).to.deep.equal([])
  })

  it('will refuse operators that are not supported', async () => {
    let error: any
    await coll.findOne({ name: { $where: 'x' } }).catch((ex) => (error = ex))
    expect(error).to.be.instanceOf(Error)
  })

  it('will sort, limit and project', async () => {
    const docs = await coll.find().sort({ count: -1 }).limit(2).project({ name: 1 }).toArray()
    expect(docs).to.deep.equal([
      { _id: '1', name: 'One' },
      { _id: '3', name: 'Wiedźmin\'s "quotes"' },
    ])
    const user = await coll.findOne({ _id: '2' }, { projection: { userId: 0, tags: 0 } })
    expect(user).to.deep.equal({ _id: '2', name: 'Two', count: 1 })
  })

  it('will update, upsert and delete', async () => {
    await coll.updateOne({ _id: '1' }, { $set: { 'nested.more': 1, name: 'New' } })
    expect(await coll.findOne({ _id: '1' })).to.deep.equal({
      _id: '1',
      userId: 'a',
      name: 'New',
      count: 3,
      tags: ['x', 'y'],
      nested: { ok: true, more: 1 },
    })

    const same = await coll.updateMany({ userId: 'a' }, { $set: { userId: 'a' } })
    expect([same.matchedCount, same.modifiedCount]).to.deep.equal([2, 0])

    await coll.updateOne({ _id: 'new' }, { $set: { count: 9 } }, { upsert: true })
    expect(await coll.findOne({ _id: 'new' })).to.deep.equal({ _id: 'new', count: 9 })

    expect((await coll.deleteMany({ userId: 'a' })).deletedCount).to.equal(2)
    expect(await ids({})).to.deep.equal(['3', 'new'])
  })

  it('will reject duplicates and keep nothing of a failed batch', async () => {
    let error: any
    await coll.insertMany([{ _id: '4' }, { _id: '1' }]).catch((ex) => (error = ex))
    expect(error.code).to.equal(11000)
    expect(await coll.countDocuments()).to.equal(3)
  })

  it('will read the notation of MongoDB exports', () => {
    const date = new Date('2026-01-02T03:04:05.000Z')
    expect(decode(encode({ date }))).to.deep.equal({ date })
    expect(
      decode('{"_id":{"$oid":"abc"},"n":{"$numberLong":"5"},"text":"{\\"$date\\":1}"}')
    ).to.deep.equal({ _id: 'abc', n: 5, text: '{"$date":1}' })
  })
})
