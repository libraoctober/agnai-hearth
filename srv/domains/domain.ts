import type { Provider as EventProvider, StoreEvent } from 'evtstore'
import { VersionError } from 'evtstore/provider/error'
import { createEventsMapper, toArray } from 'evtstore/provider/util'
import { logger } from '../middleware'
import { getDb } from '../db/client'
import { Provider, createDomainV2 } from 'evtstore'
import { billingAgg } from './billing/agg'
import { subsAgg } from './subs/agg'
import { patronAgg } from './patreons'

let resolver: (provider: any) => void

export const providerAsync: Promise<Provider<any>> = new Promise((resolve) => {
  resolver = resolve
})

export async function setupDomain() {
  const events = getDb().raw('evtstore-events')
  const bookmarks = getDb().raw('evtstore-bookmarks')

  await bookmarks.createIndex({ bookmark: 1 }, { name: 'bookmark-index', unique: true })
  await events.createIndex(
    { stream: 1, aggregateId: 1, version: 1 },
    { name: 'stream-id-version-index', unique: true }
  )

  const find = async (filter: Record<string, any>, limit = 0) =>
    (await events.find(filter).sort({ position: 1 }).limit(limit).toArray()) as StoreEvent<any>[]

  const provider: EventProvider<any> = {
    driver: 'sqlite',
    limit: 1000,
    onError: (err, stream, bookmark, event) => {
      logger.error({ err, event, stream, bookmark }, `Event failed`)
    },
    getPosition: async (bookmark) => (await bookmarks.findOne({ bookmark }))?.position ?? 0,
    setPosition: async (bookmark, position) => {
      await bookmarks.updateOne({ bookmark }, { $set: { position } }, { upsert: true })
    },
    getEventsFor: (stream, aggregateId, from) =>
      find({ stream, aggregateId, position: from === undefined ? undefined : { $gt: from } }),
    getEventsFrom: (stream, from, limit) =>
      find({ stream: { $in: toArray(stream) }, position: { $gt: from } }, limit ?? 1000),
    getLastEventFor: async (stream, aggregateId) =>
      (await find({ stream: { $in: toArray(stream) }, aggregateId })).pop(),
    createEvents: createEventsMapper(0),
    append: async (_stream, _aggregateId, _version, newEvents) => {
      const [last] = await events.find().sort({ position: -1 }).limit(1).toArray()
      let position = last?.position ?? 0
      const added = newEvents.map((event) => ({ ...event, position: ++position }))
      try {
        await events.insertMany(added)
      } catch (ex: any) {
        throw ex?.code === 11000 ? new VersionError() : ex
      }
      return added
    },
  }

  resolver(provider)
}

const { domain, createHandler } = createDomainV2(
  { provider: providerAsync, useCache: false },
  { billing: billingAgg, subscription: subsAgg, patron: patronAgg }
)

export { domain, createHandler }
