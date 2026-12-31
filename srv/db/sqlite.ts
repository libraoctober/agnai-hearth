import { randomBytes } from 'crypto'
import { mkdirSync } from 'fs'
import { dirname } from 'path'
import { DatabaseSync, StatementSync } from 'node:sqlite'
import type { Collection as MongoCollection, Document } from 'mongodb'

/**
 * A single-file database that supports the subset of the MongoDB collection API used by the server.
 *
 * Every collection is a table of JSON documents. SQL only narrows down the candidates using the ID
 * and the indexed fields. `matches()` always makes the final decision, so a filter that can't be
 * expressed in SQL is slower, but never incorrect. Anything unsupported throws.
 */

type Doc = Record<string, any>
type Param = string | number

type Methods =
  | 'find'
  | 'findOne'
  | 'insertOne'
  | 'insertMany'
  | 'updateOne'
  | 'updateMany'
  | 'deleteOne'
  | 'deleteMany'
  | 'countDocuments'
  | 'createIndex'

export type Collection<T extends Document> = Pick<MongoCollection<T>, Methods>

export class DuplicateKeyError extends Error {
  code = 11000
}

export class Database {
  private db: DatabaseSync
  private collections = new Map<string, JsonCollection>()
  private statements = new Map<string, StatementSync>()

  constructor(file: string) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
    this.db = new DatabaseSync(file)
    this.db.exec('PRAGMA busy_timeout = 10000')
    this.db.exec('PRAGMA journal_mode = WAL')
    // Every completed change survives a power failure
    this.db.exec('PRAGMA synchronous = FULL')
  }

  collection<T extends Document = Document>(name: string): Collection<T> {
    return this.raw(name) as unknown as Collection<T>
  }

  raw(name: string) {
    let coll = this.collections.get(name)
    if (!coll) {
      coll = new JsonCollection(this, name)
      this.collections.set(name, coll)
    }
    return coll
  }

  names(): string[] {
    const rows = this.prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`
    ).all()
    return rows.map((row) => `${row.name}`)
  }

  prepare(sql: string) {
    let statement = this.statements.get(sql)
    if (!statement) {
      statement = this.db.prepare(sql)
      this.statements.set(sql, statement)
    }
    return statement
  }

  exec(sql: string) {
    this.db.exec(sql)
  }

  /** The callback must be synchronous, otherwise unrelated changes would become part of it */
  transaction<T>(callback: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = callback()
      this.db.exec('COMMIT')
      return result
    } catch (ex) {
      this.db.exec('ROLLBACK')
      throw ex
    }
  }

  close() {
    this.statements.clear()
    this.db.close()
  }
}

export class JsonCollection {
  private table: string
  private indexed = new Set<string>()

  constructor(private db: Database, private name: string) {
    this.table = quote(name)
    db.exec(
      `CREATE TABLE IF NOT EXISTS ${this.table} (pos INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, doc TEXT NOT NULL)`
    )
  }

  async createIndex(keys: Record<string, 1 | -1>, opts: { name: string; unique?: boolean }) {
    const fields = Object.keys(keys)
    const columns = fields.map((field) => `${extract(field)}${keys[field] === -1 ? ' DESC' : ''}`)
    this.db.exec(
      `CREATE ${opts.unique ? 'UNIQUE ' : ''}INDEX IF NOT EXISTS ${quote(opts.name)} ON ${
        this.table
      } (${columns.join(', ')})`
    )
    for (const field of fields) this.indexed.add(field)
    return opts.name
  }

  find(filter: Doc = {}, opts: { projection?: Doc } = {}) {
    return new Cursor(() => this.select(filter).map((row) => row.doc), opts.projection)
  }

  async findOne(filter: Doc = {}, opts: { projection?: Doc } = {}) {
    const [row] = this.select(filter, true)
    if (!row) return null
    return opts.projection ? project(row.doc, opts.projection) : row.doc
  }

  async countDocuments(filter: Doc = {}) {
    return this.select(filter).length
  }

  async insertOne(doc: Doc) {
    this.insert(doc)
    return { acknowledged: true, insertedId: doc._id }
  }

  async insertMany(docs: Doc[]) {
    this.db.transaction(() => {
      for (const doc of docs) this.insert(doc)
    })
    return { acknowledged: true, insertedCount: docs.length }
  }

  async updateOne(filter: Doc, update: Doc, opts: { upsert?: boolean } = {}) {
    return this.update(filter, update, true, opts.upsert)
  }

  async updateMany(filter: Doc, update: Doc, opts: { upsert?: boolean } = {}) {
    return this.update(filter, update, false, opts.upsert)
  }

  async deleteOne(filter: Doc, _opts?: unknown) {
    return this.remove(filter, true)
  }

  async deleteMany(filter: Doc, _opts?: unknown) {
    return this.remove(filter, false)
  }

  /** Synchronous, so that many documents can be added as part of one `transaction()` */
  load(docs: Iterable<Doc>) {
    for (const doc of docs) this.insert(doc)
  }

  clear() {
    this.db.exec(`DELETE FROM ${this.table}`)
  }

  count() {
    return Number(this.db.prepare(`SELECT count(*) AS total FROM ${this.table}`).get()!.total)
  }

  /** Reads one document at a time, for when a collection may not fit in memory */
  *each(): Generator<Doc> {
    const rows = this.db.prepare(`SELECT doc FROM ${this.table} WHERE pos > ? ORDER BY pos LIMIT 1`)
    const next = this.db.prepare(`SELECT min(pos) AS pos FROM ${this.table} WHERE pos > ?`)
    let pos = -1
    while (true) {
      const row = rows.get(pos)
      if (!row) return
      pos = Number(next.get(pos)!.pos)
      yield decode(`${row.doc}`)
    }
  }

  private select(filter: Doc, single = false) {
    const found: Array<{ pos: number; json: string; doc: Doc }> = []
    const where = this.toSql(filter)
    const sql = `SELECT pos, doc FROM ${this.table}${
      where ? ` WHERE ${where.sql}` : ''
    } ORDER BY pos`
    for (const row of this.db.prepare(sql).all(...(where?.params || []))) {
      const json = `${row.doc}`
      const doc = decode(json)
      if (!matches(doc, filter)) continue
      found.push({ pos: Number(row.pos), json, doc })
      if (single) break
    }
    return found
  }

  private insert(doc: Doc) {
    // Same as MongoDB: The generated ID is also assigned to the object that was provided
    if (doc._id === undefined) doc._id = randomBytes(12).toString('hex')
    try {
      this.db
        .prepare(`INSERT INTO ${this.table} (id, doc) VALUES (?, ?)`)
        .run(`${doc._id}`, encode(doc))
    } catch (ex) {
      throw this.toError(ex)
    }
  }

  private update(filter: Doc, update: Doc, single: boolean, upsert?: boolean) {
    const rows = this.select(filter, single)
    const result = {
      acknowledged: true,
      matchedCount: rows.length,
      modifiedCount: 0,
      upsertedCount: 0,
      upsertedId: null as string | null,
    }

    if (!rows.length) {
      if (!upsert) return result
      const doc: Doc = {}
      for (const [key, value] of Object.entries(filter)) {
        if (!key.startsWith('$') && !isOperators(value)) set(doc, key, value)
      }
      applyUpdate(doc, update)
      this.insert(doc)
      return { ...result, upsertedCount: 1, upsertedId: doc._id }
    }

    this.db.transaction(() => {
      for (const { pos, doc, json } of rows) {
        const id = doc._id
        applyUpdate(doc, update)
        if (doc._id !== id) throw new Error(`The _id of a document can't be changed (${this.name})`)
        const next = encode(doc)
        if (next === json) continue
        try {
          this.db.prepare(`UPDATE ${this.table} SET doc = ? WHERE pos = ?`).run(next, pos)
        } catch (ex) {
          throw this.toError(ex)
        }
        result.modifiedCount++
      }
    })
    return result
  }

  private remove(filter: Doc, single: boolean) {
    const rows = this.select(filter, single)
    this.db.transaction(() => {
      const statement = this.db.prepare(`DELETE FROM ${this.table} WHERE pos = ?`)
      for (const { pos } of rows) statement.run(pos)
    })
    return { acknowledged: true, deletedCount: rows.length }
  }

  private toError(ex: any) {
    if (!`${ex?.message}`.includes('UNIQUE constraint')) return ex
    return new DuplicateKeyError(`Duplicate key in ${this.name}: ${ex.message}`)
  }

  /** Returns undefined when nothing can be narrowed down */
  private toSql(filter: Doc): { sql: string; params: Param[] } | undefined {
    const parts: string[] = []
    const params: Param[] = []

    for (const [key, value] of Object.entries(filter)) {
      if (key === '$and' || key === '$or') {
        const subs = (value as Doc[]).map((sub) => this.toSql(sub))
        const usable = subs.filter((sub) => !!sub)
        if (!usable.length || (key === '$or' && usable.length !== subs.length)) continue
        parts.push(`(${usable.map((sub) => sub.sql).join(key === '$or' ? ' OR ' : ' AND ')})`)
        for (const sub of usable) params.push(...sub.params)
        continue
      }

      const column = key === '_id' ? 'id' : this.indexed.has(key) ? extract(key) : undefined
      if (!column) continue

      if (typeof value === 'string') {
        parts.push(`${column} = ?`)
        params.push(value)
      } else if (
        isOperators(value) &&
        Array.isArray(value.$in) &&
        value.$in.every((item: unknown) => typeof item === 'string')
      ) {
        parts.push(`${column} IN (SELECT value FROM json_each(?))`)
        params.push(JSON.stringify(value.$in))
      }
    }

    return parts.length ? { sql: parts.join(' AND '), params } : undefined
  }
}

class Cursor {
  private order?: Record<string, 1 | -1>
  private max = 0
  private offset = 0

  constructor(private load: () => Doc[], private projection?: Doc) {}

  project(projection: Doc) {
    this.projection = projection
    return this
  }

  sort(order: Record<string, 1 | -1>) {
    this.order = order
    return this
  }

  limit(max: number) {
    this.max = max
    return this
  }

  skip(offset: number) {
    this.offset = offset
    return this
  }

  async toArray() {
    let docs = this.load()
    const { order, projection } = this
    if (order) {
      docs.sort((l, r) => {
        for (const field in order) {
          const diff = compare(get(l, field), get(r, field))
          if (diff) return diff * order[field]
        }
        return 0
      })
    }
    if (this.offset || this.max) {
      docs = docs.slice(this.offset, this.max ? this.offset + this.max : undefined)
    }
    return projection ? docs.map((doc) => project(doc, projection)) : docs
  }
}

function quote(name: string) {
  return `"${name.replace(/"/g, '""')}"`
}

function extract(field: string) {
  if (!/^[\w.]+$/.test(field)) throw new Error(`Unsupported field name: ${field}`)
  return `json_extract(doc, '$.${field}')`
}

/** Dates and values that only exist in MongoDB use the same notation as MongoDB's own exports */
export function encode(value: unknown) {
  return JSON.stringify(value, function (this: any, key, val) {
    const original = this[key]
    if (original instanceof Date) return { $date: original.toISOString() }
    return val
  })
}

export function decode(json: string): any {
  if (!json.includes('"$')) return JSON.parse(json)
  return JSON.parse(json, (_, value) => {
    if (!value || typeof value !== 'object') return value
    const keys = Object.keys(value)
    if (keys.length !== 1 || keys[0][0] !== '$') return value
    const inner = value[keys[0]]
    switch (keys[0]) {
      case '$date':
        return new Date(inner?.$numberLong ? Number(inner.$numberLong) : inner)
      case '$oid':
        return inner
      case '$numberInt':
      case '$numberLong':
      case '$numberDouble':
      case '$numberDecimal':
        return Number(inner)
      case '$timestamp':
        // Only needs to keep the order
        return inner.t * 1_000_000 + inner.i
    }
    return value
  })
}

function get(doc: any, path: string): any {
  let value = doc
  for (const key of path.split('.')) {
    if (value === undefined || value === null) return undefined
    value = value[key]
  }
  return value
}

function assertSafe(key: string) {
  if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
    throw new Error(`Unsupported field name: ${key}`)
  }
}

function set(doc: Doc, path: string, value: unknown) {
  if (value === undefined) return
  const keys = path.split('.')
  keys.forEach(assertSafe)
  const last = keys.pop()!
  let target = doc
  for (const key of keys) {
    if (target[key] === undefined) target[key] = {}
    target = target[key]
    if (!target || typeof target !== 'object') throw new Error(`Cannot set ${path}`)
  }
  target[last] = value
}

function isOperators(value: any): value is Doc {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  if (value instanceof Date || value instanceof RegExp) return false
  return Object.keys(value).some((key) => key.startsWith('$'))
}

export function matches(doc: Doc, filter: Doc): boolean {
  for (const [key, expected] of Object.entries(filter)) {
    // Same as the `ignoreUndefined` option of MongoDB
    if (expected === undefined) continue

    if (key === '$and') {
      if (!expected.every((sub: Doc) => matches(doc, sub))) return false
      continue
    }
    if (key === '$or') {
      if (!expected.some((sub: Doc) => matches(doc, sub))) return false
      continue
    }
    if (key.startsWith('$')) throw new Error(`Unsupported filter: ${key}`)

    const value = get(doc, key)
    if (!isOperators(expected)) {
      if (!equals(value, expected)) return false
      continue
    }

    for (const [op, arg] of Object.entries(expected)) {
      if (arg === undefined) continue
      if (!matchOperator(value, op, arg)) return false
    }
  }
  return true
}

function matchOperator(value: any, op: string, arg: any): boolean {
  switch (op) {
    case '$ne':
      return !equals(value, arg)
    case '$in':
      return arg.some((item: any) => equals(value, item))
    case '$exists':
      return (value !== undefined) === !!arg
    case '$regex':
      return typeof value === 'string' && value.search(arg) !== -1
    case '$gt':
    case '$gte':
    case '$lt':
    case '$lte': {
      // Values of different types never match
      if (value === undefined || value === null || typeof value !== typeof arg) return false
      const diff = compare(value, arg)
      if (op === '$gt') return diff > 0
      if (op === '$gte') return diff >= 0
      if (op === '$lt') return diff < 0
      return diff <= 0
    }
  }
  throw new Error(`Unsupported filter: ${op}`)
}

/** A missing field equals null, and an array equals each of its items */
function equals(value: any, expected: any): boolean {
  if (expected === null || expected === undefined) return value === null || value === undefined
  if (Array.isArray(value) && value.some((item) => same(item, expected))) return true
  return same(value, expected)
}

function same(left: any, right: any) {
  if (left === right) return true
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false
  return encode(left) === encode(right)
}

function compare(left: any, right: any) {
  if (left === undefined || left === null) return right === undefined || right === null ? 0 : -1
  if (right === undefined || right === null) return 1
  return left < right ? -1 : left > right ? 1 : 0
}

function project(doc: Doc, projection: Doc) {
  const fields = Object.keys(projection).filter((path) => path !== '_id')
  if (fields.length && fields.every((path) => !projection[path])) {
    const next = { ...doc }
    for (const path of fields) {
      if (path.includes('.')) throw new Error(`Unsupported projection: ${path}`)
      delete next[path]
    }
    if (projection._id === 0) delete next._id
    return next
  }

  const next: Doc = {}
  if (projection._id !== 0 && doc._id !== undefined) next._id = doc._id
  for (const path of fields) {
    if (!projection[path]) throw new Error(`Unsupported projection: ${path}`)
    set(next, path, get(doc, path))
  }
  return next
}

function applyUpdate(doc: Doc, update: Doc) {
  for (const [op, fields] of Object.entries(update)) {
    for (const [path, value] of Object.entries(fields as Doc)) {
      if (value === undefined) continue
      switch (op) {
        case '$set':
          set(doc, path, value)
          break

        case '$push': {
          const list = get(doc, path)
          if (list === undefined) set(doc, path, [value])
          else if (Array.isArray(list)) list.push(value)
          else throw new Error(`Cannot add to ${path}: It is not a list`)
          break
        }

        case '$pull': {
          const list = get(doc, path)
          if (!Array.isArray(list)) break
          const remove = (item: any) =>
            value && typeof value === 'object' ? !!item && matches(item, value) : same(item, value)
          set(
            doc,
            path,
            list.filter((item) => !remove(item))
          )
          break
        }

        default:
          throw new Error(`Unsupported update: ${op}`)
      }
    }
  }
}
