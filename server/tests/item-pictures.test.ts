import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { deflateSync } from 'node:zlib'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import { createCompany } from '../src/company.js'
import type { Db } from '../src/db.js'
import { imageInfo } from '../src/routes/pictures.js'

/* Item pictures (BRD v1.2, BR-59 to BR-61): upload, preview, replace and remove a picture on an item; wrong files refused;
   who may add and who may see; a variant shows its family's picture; the company setting for pictures in reports is off by
   default and only an administrator changes it; another company never sees them. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', WH = '', SAL = '', FIN = '', HR = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'yousuf', 'aisha', 'arjun', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; WH = c[1]!; SAL = c[2]!; FIN = c[3]!; HR = c[4]!
})
after(async () => teardown?.())
type R = { statusCode: number; body: string; rawPayload: Buffer; headers: Record<string, string>; json: () => any }
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } }) as unknown as Promise<R>
const ok = async (r: Promise<R>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const fails = async (r: Promise<R>, code: number, text?: RegExp) => { const x = await r; assert.equal(x.statusCode, code, x.body); if (text) assert.match(x.json().message ?? x.body, text) }

/** A real PNG of w × h pixels (one colour). */
function png(w: number, h: number, rgb = [200, 40, 40]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
  const chunk = (t: string, d: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t, 'latin1'), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]) }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => rgb).flat())])
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))), chunk('IEND', Buffer.alloc(0))])
}
/** A JPEG header with a start-of-frame of w × h (enough for the size check). */
function jpeg(w: number, h: number) {
  const sof = Buffer.from([0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1])
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]), sof, Buffer.from([0xff, 0xd9])])
}
const uri = (b: Buffer, mime = 'image/png') => `data:${mime};base64,${b.toString('base64')}`
const body = (fileName = 'led-panel.png', full = png(800, 600), thumb = png(160, 120)) => ({ fileName, picture: uri(full), thumb: uri(thumb) })

test('the header check reads PNG, JPEG and WebP sizes and refuses anything else', () => {
  assert.deepEqual(imageInfo(png(30, 20)), { mime: 'image/png', width: 30, height: 20 })
  assert.deepEqual(imageInfo(jpeg(640, 480)), { mime: 'image/jpeg', width: 640, height: 480 })
  const webp = Buffer.alloc(30); webp.write('RIFF', 0, 'latin1'); webp.write('WEBP', 8, 'latin1'); webp.write('VP8X', 12, 'latin1'); webp.writeUIntLE(99, 24, 3); webp.writeUIntLE(49, 27, 3)
  assert.deepEqual(imageInfo(webp), { mime: 'image/webp', width: 100, height: 50 })
  assert.equal(imageInfo(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null)
  assert.equal(imageInfo(Buffer.from('GIF89a' + 'x'.repeat(30))), null)
})

let FIRST = ''
test('upload, preview, replace and remove; the old picture is kept for the audit trail', async () => {
  // no picture yet: the item says so, and items without one stay as they were
  assert.equal((await ok(req('GET', '/api/items/LED-12', OWN))).pictureId, null)
  const up = await ok(req('POST', '/api/items/led-12/picture', OWN, body()))
  assert.equal(up.sku, 'LED-12'); assert.equal(up.width, 800); assert.equal(up.height, 600); assert.equal(up.replaced, false)
  FIRST = up.pictureId
  assert.equal((await ok(req('GET', '/api/items/LED-12', OWN))).pictureId, FIRST)
  const list = await ok(req('GET', '/api/items?q=LED-12', OWN))
  assert.equal(list.rows.find((r: any) => r.sku === 'LED-12').pictureId, FIRST)
  // the thumbnail and the larger preview, served as images, cached because a new upload gets a new address
  const th = await req('GET', `/api/item-pictures/${FIRST}?size=thumb`, OWN)
  assert.equal(th.statusCode, 200); assert.equal(th.headers['content-type'], 'image/png')
  assert.deepEqual(imageInfo(th.rawPayload), { mime: 'image/png', width: 160, height: 120 })
  assert.match(th.headers['cache-control']!, /immutable/); assert.equal(th.headers['x-content-type-options'], 'nosniff')
  const full = await req('GET', `/api/item-pictures/${FIRST}`, OWN)
  assert.equal(imageInfo(full.rawPayload)!.width, 800)
  // replace: a new picture, the first one no longer served but kept, with who replaced it
  const rep = await ok(req('POST', '/api/items/LED-12/picture', OWN, body('panel-new.jpg', jpeg(1200, 900), jpeg(160, 120))))
  assert.equal(rep.replaced, true); assert.notEqual(rep.pictureId, FIRST)
  await fails(req('GET', `/api/item-pictures/${FIRST}?size=thumb`, OWN), 404)
  assert.equal((await ok(req('GET', '/api/items/LED-12', OWN))).pictureId, rep.pictureId)
  const kept = await owner.query(`SELECT id, removed_at IS NOT NULL AS gone, removed_by FROM item_picture WHERE company_id='marwa' AND sku='LED-12' ORDER BY uploaded_at`)
  assert.equal(kept.rows.length, 2); assert.equal(kept.rows[0].gone, true); assert.ok(kept.rows[0].removed_by)
  // remove: the item shows no picture; nothing is deleted
  await ok(req('POST', '/api/items/LED-12/picture/remove', OWN, {}))
  assert.equal((await ok(req('GET', '/api/items/LED-12', OWN))).pictureId, null)
  await fails(req('POST', '/api/items/LED-12/picture/remove', OWN, {}), 404)
  assert.equal((await owner.query(`SELECT count(*)::int AS n FROM item_picture WHERE company_id='marwa' AND sku='LED-12'`)).rows[0].n, 2)
  // every step is in the audit trail, without the image itself
  const a = await owner.query(`SELECT action, after FROM audit_log WHERE company_id='marwa' AND entity='item' AND entity_id='LED-12' AND action LIKE 'picture_%' ORDER BY id`)
  assert.deepEqual(a.rows.map((r: any) => r.action), ['picture_add', 'picture_replace', 'picture_remove'])
  assert.ok(!JSON.stringify(a.rows).includes('iVBOR'))
})

test('wrong files are refused: other types, a renamed file, too large, an unknown item', async () => {
  await fails(req('POST', '/api/items/LED-12/picture', OWN, body('drawing.gif')), 400, /JPG, PNG or WebP/)
  await fails(req('POST', '/api/items/LED-12/picture', OWN, body('drawing.svg')), 400, /JPG, PNG or WebP/)
  await fails(req('POST', '/api/items/LED-12/picture', OWN, { fileName: 'notes.png', picture: uri(Buffer.from('just some text, not a picture at all')), thumb: uri(png(10, 10)) }), 400, /not a JPG, PNG or WebP/)
  await fails(req('POST', '/api/items/LED-12/picture', OWN, body('big.png', png(2000, 100))), 400, /at most 1600 pixels/)
  await fails(req('POST', '/api/items/LED-12/picture', OWN, body('big.png', png(800, 600), png(400, 300))), 400, /thumbnail/)
  await fails(req('POST', '/api/items/NO-SUCH/picture', OWN, body()), 404)
  assert.equal((await ok(req('GET', '/api/items/LED-12', OWN))).pictureId, null, 'nothing was kept')
})

test('who may add and who may see a picture', async () => {
  // the warehouse edits items, so it may add one; sales and finance see items but do not change them
  const w = await ok(req('POST', '/api/items/LED-12/picture', WH, body()))
  await fails(req('POST', '/api/items/LED-12/picture', SAL, body()), 403)
  await fails(req('POST', '/api/items/LED-12/picture', FIN, body()), 403)
  await fails(req('POST', '/api/items/LED-12/picture/remove', SAL, {}), 403)
  for (const c of [SAL, FIN]) assert.equal((await req('GET', `/api/item-pictures/${w.pictureId}?size=thumb`, c)).statusCode, 200)
  // HR sees no items, so no pictures either
  await fails(req('GET', `/api/item-pictures/${w.pictureId}?size=thumb`, HR), 403)
  // a picture never blocks saving the item itself
  const it = await ok(req('GET', '/api/items/LED-12', OWN))
  const { pictureId: _p, familyPictureId: _f, units, ...rest } = it
  void _p; void _f
  await ok(req('PUT', '/api/items/LED-12', OWN, { ...rest, units, reorderLevel: '12' }))
  assert.equal((await ok(req('GET', '/api/items/LED-12', OWN))).pictureId, w.pictureId)
})

test('a variant with no picture of its own shows its family\'s; its own picture wins', async () => {
  const t = await ok(req('POST', '/api/item-templates', OWN, { sku: 'PIC-FAM', name: 'Picture family', cost: '1', price: '2', attributes: [{ name: 'Size', values: [{ value: 'S' }, { value: 'M' }] }] }))
  const [a, b] = t.made as string[]
  assert.ok(a && b)
  const fam = await ok(req('POST', '/api/items/PIC-FAM/picture', OWN, body('family.png')))
  const va = await ok(req('GET', `/api/items/${a}`, OWN))
  assert.equal(va.pictureId, null); assert.equal(va.familyPictureId, fam.pictureId)
  const own = await ok(req('POST', `/api/items/${b}/picture`, OWN, body('own.png')))
  const vb = await ok(req('GET', `/api/items/${b}`, OWN))
  assert.equal(vb.pictureId, own.pictureId); assert.equal(vb.familyPictureId, fam.pictureId)
})

test('an item with a picture can still be deleted while nothing else uses it', async () => {
  await ok(req('POST', '/api/items', OWN, { sku: 'PIC-DEL', name: 'Picture delete check', uom: 'PCS', kind: 'service' }))
  await ok(req('POST', '/api/items/PIC-DEL/picture', OWN, body()))
  const d = await ok(req('GET', '/api/records/item/PIC-DEL/dependents', OWN))
  assert.equal(d.deletable, true, JSON.stringify(d.blockers))
  await ok(req('DELETE', '/api/records/item/PIC-DEL', OWN))
  await fails(req('GET', '/api/items/PIC-DEL', OWN), 404)
})

test('pictures in reports: off by default, switched by an administrator only, kept across sessions', async () => {
  assert.equal((await ok(req('GET', '/api/company', OWN))).itemPicturesInReports, false)
  for (const c of [SAL, FIN, WH, HR]) await fails(req('PUT', '/api/company/item-pictures', c, { inReports: true }), 403)
  assert.deepEqual(await ok(req('PUT', '/api/company/item-pictures', OWN, { inReports: true })), { inReports: true })
  // a new sign-in, and every role, reads the same setting
  const again = await login(app, 'aisha@marwacoast.example')
  assert.equal((await ok(req('GET', '/api/company', again))).itemPicturesInReports, true)
  // switched off again: the pictures stay stored
  await ok(req('PUT', '/api/company/item-pictures', OWN, { inReports: false }))
  assert.equal((await ok(req('GET', '/api/company', OWN))).itemPicturesInReports, false)
  assert.ok((await ok(req('GET', '/api/items/LED-12', OWN))).pictureId, 'the picture is still there')
  const a = await owner.query(`SELECT before, after FROM audit_log WHERE company_id='marwa' AND entity='company_item_pictures' ORDER BY id`)
  assert.equal(a.rows.length, 2)
})

test('another company never sees this company\'s pictures or setting', async () => {
  await createCompany(owner, { id: 'pic-other-co', name: 'Pic Other Co', owner: { email: 'zara@picother.example', name: 'Zara', password: 'Pic-other-2026' } })
  const z = await login(app, 'zara@picother.example', 'Pic-other-2026')
  const mine = (await ok(req('GET', '/api/items/LED-12', OWN))).pictureId
  await fails(req('GET', `/api/item-pictures/${mine}?size=thumb`, z), 404)
  await ok(req('PUT', '/api/company/item-pictures', OWN, { inReports: true }))
  assert.equal((await ok(req('GET', '/api/company', z))).itemPicturesInReports, false)
  await fails(req('POST', '/api/items/LED-12/picture', z, body()), 404)
})
