import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, cq } from '../db.js'
import { audit } from '../audit.js'
import { can, forbidden, notFound, badRequest, requirePerm, HttpError, type Principal } from '../access.js'
import { me } from '../app.js'

/**
 * Item pictures (BRD v1.2, BR-59 to BR-61). The user picks their own photo; the browser makes a preview (at most
 * 1600 px on its longer side) and a thumbnail (at most 160 px) from it, which also drops the camera's hidden data.
 * Both are checked again here, by their first bytes and their size in pixels, before they are kept. One live picture
 * per item; a replaced or removed picture is marked removed (who and when) and kept for the audit trail.
 * A variant with no picture of its own shows its product family's picture.
 */
export const PICTURE_MAX_BYTES = 2 * 1024 * 1024
export const THUMB_MAX_BYTES = 100 * 1024
export const PICTURE_MAX_PX = 1600
export const THUMB_MAX_PX = 160
const USER_HOUR_BYTES = Number(process.env.UPLOAD_HOURLY_MB ?? 100) * 1024 * 1024

type Mime = 'image/jpeg' | 'image/png' | 'image/webp'
/** The image type by its first bytes, and its width and height read from its header; null when it is not one of the three. */
export function imageInfo(b: Buffer): { mime: Mime; width: number; height: number } | null {
  if (b.length < 24) return null
  // PNG: signature, then the IHDR chunk with width and height
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && b.subarray(12, 16).toString('latin1') === 'IHDR')
    return { mime: 'image/png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) }
  // WebP: RIFF....WEBP, then a VP8 (lossy), VP8L (lossless) or VP8X (extended) chunk
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' && b.length >= 30) {
    const kind = b.subarray(12, 16).toString('latin1')
    if (kind === 'VP8 ' && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) return { mime: 'image/webp', width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff }
    if (kind === 'VP8L' && b[20] === 0x2f) { const v = b.readUInt32LE(21); return { mime: 'image/webp', width: (v & 0x3fff) + 1, height: ((v >> 14) & 0x3fff) + 1 } }
    if (kind === 'VP8X') return { mime: 'image/webp', width: (b.readUIntLE(24, 3)) + 1, height: (b.readUIntLE(27, 3)) + 1 }
    return null
  }
  // JPEG: walk the markers to the first start-of-frame
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    let i = 2
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue }
      const m = b[i + 1]!
      if (m === 0xff) { i++; continue }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue }
      const len = b.readUInt16BE(i + 2)
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { mime: 'image/jpeg', height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) }
      i += 2 + len
    }
    return null
  }
  return null
}

const decode = (v: string) => Buffer.from(v.replace(/^data:[^,]*,/, ''), 'base64')
/** Anyone who sees items in lists, documents or reports sees their pictures. */
export const maySeePictures = (p: Principal) => can(p, 'inventory', 'view') || can(p, 'sales', 'view') || can(p, 'procurement', 'view')

export async function pictureRoutes(app: FastifyInstance) {
  const db = app.db

  /** Upload a picture for an item, or replace the one it has. */
  app.post('/items/:sku/picture', { bodyLimit: 4 * 1024 * 1024 }, async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'create')
    const sku = (req.params as { sku: string }).sku.toUpperCase()
    const b = z.object({ fileName: z.string().trim().min(1).max(200), picture: z.string().min(1), thumb: z.string().min(1) }).parse(req.body)
    if (!/\.(jpe?g|png|webp)$/i.test(b.fileName)) throw badRequest('Choose a JPG, PNG or WebP picture.')
    const pic = decode(b.picture), th = decode(b.thumb)
    const pi = imageInfo(pic), ti = imageInfo(th)
    if (!pi || !ti) throw badRequest(`${b.fileName} is not a JPG, PNG or WebP picture.`)
    if (pic.length > PICTURE_MAX_BYTES) throw badRequest('The picture is larger than 2 MB after resizing. Choose a smaller photo.')
    if (th.length > THUMB_MAX_BYTES) throw badRequest('The thumbnail is too large.')
    if (pi.width < 1 || pi.height < 1 || pi.width > PICTURE_MAX_PX || pi.height > PICTURE_MAX_PX) throw badRequest(`The picture can be at most ${PICTURE_MAX_PX} pixels on each side.`)
    if (ti.width < 1 || ti.height < 1 || ti.width > THUMB_MAX_PX || ti.height > THUMB_MAX_PX) throw badRequest(`The thumbnail can be at most ${THUMB_MAX_PX} pixels on each side.`)
    const name = b.fileName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    const id = randomUUID()
    return withCompany(db, p.companyId, async tx => {
      const it = (await tx.query<{ sku: string }>('SELECT sku FROM item WHERE company_id=$1 AND sku=$2 FOR UPDATE', [p.companyId, sku])).rows[0]
      if (!it) throw notFound('Item')
      const mine = (await tx.query<{ n: string }>(
        `SELECT COALESCE(sum(size_bytes + length(thumb)), 0) AS n FROM item_picture WHERE company_id=$1 AND uploaded_by=$2 AND uploaded_at > now() - interval '1 hour'`, [p.companyId, p.userId])).rows[0]!.n
      if (Number(mine) + pic.length + th.length > USER_HOUR_BYTES) throw new HttpError(429, 'You have uploaded a lot in the last hour. Try again later.', 'rate_limited')
      const before = (await tx.query<{ id: string; file_name: string }>('SELECT id, file_name FROM item_picture WHERE company_id=$1 AND sku=$2 AND removed_at IS NULL', [p.companyId, sku])).rows[0]
      if (before) await tx.query('UPDATE item_picture SET removed_at=now(), removed_by=$3 WHERE company_id=$1 AND id=$2', [p.companyId, before.id, p.userId])
      await tx.query(`INSERT INTO item_picture (company_id, id, sku, file_name, mime, width, height, size_bytes, content, thumb_mime, thumb, uploaded_by)
                      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [p.companyId, id, sku, name, pi.mime, pi.width, pi.height, pic.length, pic, ti.mime, th, p.userId])
      await audit(tx, p, before ? 'picture_replace' : 'picture_add', 'item', sku, before ? { pictureId: before.id, fileName: before.file_name } : null,
        { pictureId: id, fileName: name, width: pi.width, height: pi.height, size: pic.length }, req.ip)
      return { sku, pictureId: id, fileName: name, width: pi.width, height: pi.height, size: pic.length, replaced: !!before }
    })
  })

  /** Remove an item's picture: hidden everywhere, kept for the audit trail. */
  app.post('/items/:sku/picture/remove', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'create')
    const sku = (req.params as { sku: string }).sku.toUpperCase()
    return withCompany(db, p.companyId, async tx => {
      const cur = (await tx.query<{ id: string; file_name: string }>('SELECT id, file_name FROM item_picture WHERE company_id=$1 AND sku=$2 AND removed_at IS NULL FOR UPDATE', [p.companyId, sku])).rows[0]
      if (!cur) throw notFound('Picture')
      await tx.query('UPDATE item_picture SET removed_at=now(), removed_by=$3 WHERE company_id=$1 AND id=$2', [p.companyId, cur.id, p.userId])
      await audit(tx, p, 'picture_remove', 'item', sku, { pictureId: cur.id, fileName: cur.file_name }, null, req.ip)
      return { ok: true }
    })
  })

  /** One picture, by its id: the thumbnail (?size=thumb) or the preview. A new upload has a new id, so it can be cached. */
  app.get('/item-pictures/:id', async (req, reply) => {
    const p = me(req)
    if (!maySeePictures(p)) throw forbidden('Your role cannot see items.')
    const id = (req.params as { id: string }).id
    const thumb = (req.query as { size?: string }).size === 'thumb'
    const r = (await cq(db, p.companyId,
      `SELECT ${thumb ? 'thumb_mime AS mime, thumb AS content' : 'mime, content'} FROM item_picture WHERE company_id=$1 AND id=$2 AND removed_at IS NULL`, [p.companyId, id])).rows[0]
    if (!r) throw notFound('Picture')
    reply.header('content-type', r.mime)
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "default-src 'none'; img-src 'self' data:; sandbox")
      .header('cache-control', 'private, max-age=31536000, immutable')
    return reply.send(r.content)
  })

  /** Pictures in item lists and reports: on or off for the company (off by default). Administrators only. */
  app.put('/company/item-pictures', async req => {
    const p = me(req)
    requirePerm(p, 'settings', 'create')
    const b = z.object({ inReports: z.boolean() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const cur = (await tx.query<{ v: boolean }>('SELECT item_pictures_in_reports AS v FROM company WHERE id=$1 FOR UPDATE', [p.companyId])).rows[0]
      if (!cur) throw notFound('Company')
      await tx.query('UPDATE company SET item_pictures_in_reports=$2 WHERE id=$1', [p.companyId, b.inReports])
      await audit(tx, p, 'update', 'company_item_pictures', p.companyId, { inReports: cur.v }, { inReports: b.inReports }, req.ip)
      return { inReports: b.inReports }
    })
  })
}
