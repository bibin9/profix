import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* 28 Dec, Copy on saved documents: a manual journal is read back as it was typed (who each line is for, its own narration, its
   tax code), with the VAT lines the server added marked, so a copy does not post VAT twice. */
let app: FastifyInstance, teardown: () => Promise<void>, FIN = ''
before(async () => { ({ app, teardown } = await setup()); FIN = await login(app, 'arjun@marwacoast.example') })
after(async () => teardown?.())
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }

test('a manual journal with VAT reads back line by line as typed; the added VAT line is marked', async () => {
  const j = await ok(app.inject({ method: 'POST', url: '/api/journals', headers: { cookie: FIN }, payload: { narration: 'Repairs at the counter', branchId: 'BR-DXB',
    lines: [{ account: '6300', debit: '100', taxCode: 'SR', narration: 'Glass' }, { account: '6200', debit: '40', narration: 'VAT 5% on old taxi' }, { account: '1110', credit: '145' }] } }))
  const rows = await ok(app.inject({ method: 'GET', url: `/api/journals?ref=${j.id}`, headers: { cookie: FIN } })) as { account: string; debit: string; credit: string; taxCode: string | null; autoVat: boolean; lineNarration: string | null; partyId: string | null }[]
  assert.equal(rows.length, 4)
  const typed = rows.filter(r => !r.autoVat)
  assert.deepEqual(typed.map(r => [r.account, Number(r.debit), Number(r.credit), r.taxCode]), [['6300', 100, 0, 'SR'], ['6200', 40, 0, null], ['1110', 0, 145, null]])
  assert.equal(typed[0]!.lineNarration, 'Glass')
  assert.deepEqual(rows.filter(r => r.autoVat).map(r => Number(r.debit)), [5])
})

test('a journal with no VAT marks nothing, and an automatic one carries no tax codes', async () => {
  const j = await ok(app.inject({ method: 'POST', url: '/api/journals', headers: { cookie: FIN }, payload: { narration: 'Move', branchId: 'BR-DXB', lines: [{ account: '6200', debit: '10' }, { account: '1110', credit: '10' }] } }))
  const rows = await ok(app.inject({ method: 'GET', url: `/api/journals?ref=${j.id}`, headers: { cookie: FIN } })) as { autoVat: boolean; taxCode: string | null }[]
  assert.equal(rows.length, 2); assert.ok(rows.every(r => r.autoVat === false && r.taxCode === null))
  const all = await ok(app.inject({ method: 'GET', url: '/api/journals?limit=500', headers: { cookie: FIN } })) as { sourceType?: string; autoVat: boolean; taxCode: string | null }[]
  assert.ok(all.filter(r => r.sourceType && r.sourceType !== 'manual').every(r => !r.autoVat && !r.taxCode))
})
