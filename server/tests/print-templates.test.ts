import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
// the screens' own file, read when the test runs: the server's stricter type check does not cover the screens
const { PRESETS } = await import(new URL('../../src/lib/paperTemplate.ts', import.meta.url).href) as { PRESETS: { id: string; name: string; layout: () => any }[] }

/* 31 Dec: print templates. Only the settings right changes them; everybody's documents read them; two people do not overwrite
   each other; a template that is deleted takes its documents back to the standard design. */
let app: FastifyInstance, teardown: () => Promise<void>, owner: Awaited<ReturnType<typeof setup>>['owner']
let OWN = '', others: string[] = []
before(async () => {
  ({ app, teardown, owner } = await setup())
  const c = await Promise.all(['layla', 'yousuf', 'aisha', 'arjun', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; others = c.slice(1) as string[]
})
after(async () => teardown?.())
type R = { statusCode: number; body: string; json: () => any }
const req = (method: 'GET' | 'PUT' | 'DELETE', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } }) as unknown as Promise<R>
const ok = async (r: Promise<R>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const fails = async (r: Promise<R>, code: number, text?: RegExp) => { const x = await r; assert.equal(x.statusCode, code, x.body); if (text) assert.match(x.json().message ?? x.body, text) }
const body = (name: string, rev = 0, more: object = {}) => ({ name, rev, accent: '#1F3A5F', arabic: true, message: '', layout: PRESETS[0]!.layout(), use: [], ...more })
const url = (id: string) => `/api/company/print-templates/${id}`, USE = '/api/company/print-template-use'

test('every ready-made page saves; the settings right is needed; everyone reads them', async () => {
  for (const [i, p] of PRESETS.entries()) await ok(req('PUT', url(`t-${p.id}`), OWN, body(p.name, 0, { layout: p.layout(), use: i ? [] : ['quotation', 'tax-invoice'] })))
  for (const c of others) {
    await fails(req('PUT', url('t-mine'), c, body('Mine')), 403); await fails(req('DELETE', url('t-centre'), c), 403); await fails(req('PUT', USE, c, { use: { quotation: '' } }), 403)
    const f = (await ok(req('GET', '/api/company', c))).features
    assert.equal(f.paperTemplates.length, PRESETS.length); assert.deepEqual(f.paperUse, { quotation: 't-logo-left', 'tax-invoice': 't-logo-left' })
    assert.deepEqual(f.paperTemplates[0].layout, PRESETS[0]!.layout()); assert.equal(f.paperTemplates[0].accent, '#1f3a5f')
  }
})

test('two people changing one template: the second is told, nothing is overwritten', async () => {
  const one = await ok(req('PUT', url('t-centre'), OWN, body('Centre A', 1)))
  assert.equal(one.paperTemplates.find((t: any) => t.id === 't-centre').rev, 2)
  await fails(req('PUT', url('t-centre'), OWN, body('Centre B', 1)), 409, /Someone else changed this template/)
  await fails(req('PUT', url('t-gone'), OWN, body('Gone', 3)), 409, /deleted/)
  await fails(req('PUT', url('t-other'), OWN, body('centre a')), 409, /has this name/)
})

test('a page that cannot be drawn, or that carries anything unknown, is refused', async () => {
  const l = PRESETS[0]!.layout()
  for (const bad of [{ name: ' ' }, { accent: 'red;}' }, { layout: { ...l, rows: [{ cells: [{ w: 1, items: [{ id: 'title' }] }] }] } }, { layout: { ...l, rows: [...l.rows, { cells: [{ w: 1, items: [{ id: 'lines' }] }] }] } }, { layout: { ...l, font: 'x;}body{' } }, { layout: { ...l, size: 900 } },
    { layout: { ...l, rows: [{ cells: [{ w: 1, items: [{ id: 'script' + '<' }] }] }] } }, { layout: { ...l, extra: 1 } }, { layout: { ...l, offCols: ['a"b'] } }, { use: ['<b>'] }]) await fails(req('PUT', url('t-bad'), OWN, body('Bad', 0, bad)), 400)
  await fails(req('PUT', url('T BAD'), OWN, body('Bad')), 404)
})

test('documents choose a template, go back to the standard design, and lose a deleted one; other settings are kept', async () => {
  assert.deepEqual((await ok(req('PUT', USE, OWN, { use: { quotation: 't-band', 'delivery-note': 't-band' } }))).paperUse, { quotation: 't-band', 'tax-invoice': 't-logo-left', 'delivery-note': 't-band' })
  await fails(req('PUT', USE, OWN, { use: { quotation: 't-nothing' } }), 409, /deleted/)
  await ok(req('PUT', '/api/company/theme', OWN, { theme: 'plum' }))
  assert.deepEqual((await ok(req('PUT', USE, OWN, { use: { 'tax-invoice': '' } }))).paperUse, { quotation: 't-band', 'delivery-note': 't-band' })
  const left = await ok(req('DELETE', url('t-band'), OWN))
  assert.deepEqual(left.paperUse, {}); assert.ok(!left.paperTemplates.some((t: any) => t.id === 't-band'))
  await fails(req('DELETE', url('t-band'), OWN), 404)
  assert.equal((await ok(req('GET', '/api/company', OWN))).features.theme, 'plum')
  const log = (await owner.query(`SELECT action FROM audit_log WHERE company_id='marwa' AND entity='print_template'`)).rows.map((r: any) => r.action)
  assert.deepEqual([log.filter((a: string) => a === 'create').length, log.includes('update'), log.filter((a: string) => a === 'delete').length], [PRESETS.length, true, 1])
})

test('a company keeps up to 30 templates', async () => {
  const have = (await ok(req('GET', '/api/company', OWN))).features.paperTemplates.length
  for (let i = have; i < 30; i++) await ok(req('PUT', url(`t-n${i}`), OWN, body(`N ${i}`)))
  await fails(req('PUT', url('t-n99'), OWN, body('One more')), 400, /up to 30/)
  await ok(req('PUT', url('t-n29'), OWN, body('N 29 again', 1)))
})

test('2 Jan: the address, phone, email and contact QR code are parts of a template, with what the code opens', async () => {
  // room for one more, as the test before this filled the company's thirty
  const first = (await ok(req('GET', '/api/company', OWN))).features.paperTemplates[0].id; await ok(req('DELETE', url(first), OWN))
  const l = PRESETS[0]!.layout(), rows = [...l.rows, { cells: [{ w: 1, items: [{ id: 'address' }, { id: 'phone' }, { id: 'email' }, { id: 'contactqr', size: 150 }] }] }], qr = { opens: 'link', to: 'https://pay.example', words: 'Pay here' }
  const r = await ok(req('PUT', url('t-contact'), OWN, body('Contacts', 0, { layout: { ...l, rows, qr } }))); assert.deepEqual(r.paperTemplates.find((t: any) => t.id === 't-contact').layout.qr, qr)
  await fails(req('PUT', url('t-contact'), OWN, body('Contacts', 1, { layout: { ...l, rows, qr: { ...qr, opens: 'x' } } })), 400)
})
