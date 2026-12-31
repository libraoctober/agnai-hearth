import type { RequestHandler } from 'express'
import { open, mkdir, rename, stat } from 'fs/promises'
import { basename, resolve } from 'path'
import { v4 } from 'uuid'
import { logger } from './middleware'

const SIZE = 384
const EXTS = /\.(png|jpe?g|webp)$/i

/**
 * Serve a small version of an uploaded image when requested using `?thumb=1`.
 *
 * Thumbnails are created the first time they are needed and kept in `<assets>/.thumbs`.
 * Whenever a thumbnail can't be created the request falls through to the original image.
 */
export function thumbnails(folder: string): RequestHandler {
  const cache = resolve(folder, '.thumbs')
  const pending = new Map<string, Promise<string | undefined>>()

  return async (req, res, next) => {
    if (!req.query.thumb) return next()

    // Uploaded images are never in sub-folders. This also prevents path traversal
    const name = basename(req.path)
    if (`/${name}` !== req.path || !EXTS.test(name)) return next()

    try {
      const source = resolve(folder, name)
      const info = await stat(source).catch(() => null)
      if (!info?.isFile()) return next()

      // Replacing an avatar re-uses the filename, so the name needs to include the version
      const target = resolve(cache, `${name}.${Math.floor(info.mtimeMs)}.webp`)

      let job = pending.get(target)
      if (!job) {
        job = createThumbnail(source, target).finally(() => pending.delete(target))
        pending.set(target, job)
      }

      const file = await job
      if (!file) return next()

      res.sendFile(file, { dotfiles: 'allow', headers: { 'Cache-Control': 'no-cache' } }, (err) => {
        if (err && !res.headersSent) next()
      })
    } catch (ex) {
      logger.warn({ err: ex, name }, 'Could not create thumbnail')
      next()
    }
  }
}

async function createThumbnail(source: string, target: string) {
  const exists = await stat(target).catch(() => null)
  if (exists) return target

  // Loaded on demand: The app still works, with full-size images, if sharp isn't available
  const { default: sharp } = await import('sharp')

  if (await isAnimatedPng(source)) return
  const image = sharp(source)
  const meta = await image.metadata()
  if ((meta.pages ?? 1) > 1) return

  await mkdir(resolve(target, '..'), { recursive: true })
  const temp = `${target}.${v4()}.tmp`
  await image
    .rotate()
    .resize({ width: SIZE, height: SIZE, fit: 'outside', withoutEnlargement: true })
    .webp({ quality: 80 })
    .toFile(temp)
  await rename(temp, target)
  return target
}

/** The animation header of an APNG is always located before the image data */
async function isAnimatedPng(source: string) {
  if (!/\.png$/i.test(source)) return false
  const file = await open(source)
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(65536), 0, 65536, 0)
    const head = buffer.subarray(0, bytesRead)
    const data = head.indexOf('IDAT')
    const anim = head.indexOf('acTL')
    return anim !== -1 && (data === -1 || anim < data)
  } finally {
    await file.close()
  }
}
