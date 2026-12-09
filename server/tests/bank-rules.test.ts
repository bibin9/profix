import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import { today } from '../src/stock.js'

// Bank rules and bank statement lines on the server: rules in order, statement lines imported once, and each line
// matched once to a book entry, a receipt against the invoice it pays, a rule's journal or a bank charge.
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())

type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string, method: 'POST' | 'PUT' = 'POST') => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() } // eslint-disable-line @typescript-eslint/no-explicit-any
const msg = async (r: Promise<{ statusCode: number; json: () => any }>, code = 400) => { const x = await r; assert.equal(x.statusCode, code); const e = x.json(); return (e.issues?.[0]?.message ?? e.message) as string } // eslint-disable-line @typescript-eslint/no-explicit-any
const T = today()
const tb = async (code: string) => { const r = ((await ok(get('/api/trial-balance', FIN))).rows as Row[]).find(x => x.code === code); return Number(r?.debit ?? 0) - Number(r?.credit ?? 0) }
const feed = async () => (await ok(get('/api/bank-feed', FIN))) as Row[]

let dewa = '', salik = ''
test('rules: finance creates them in order, words upper-cased; a bank or control account, VAT on income and an empty rule are refused', async () => {
  assert.match(await msg(send('/api/bank-rules', { name: '', contains: 'DEWA', direction: 'Money out', account: '6300' }, FIN)), /name/)
  assert.match(await msg(send('/api/bank-rules', { name: 'X', contains: ' , ', direction: 'Money out', account: '6300' }, FIN)), /words/)
  assert.match(await msg(send('/api/bank-rules', { name: 'X', contains: 'A', direction: 'Money out', account: '1110' }, FIN)), /not a bank account/)
  assert.match(await msg(send('/api/bank-rules', { name: 'X', contains: 'A', direction: 'Money out', account: '1200' }, FIN)), /own screens/)
  assert.match(await msg(send('/api/bank-rules', { name: 'X', contains: 'A', direction: 'Money in', account: '4100', vat: true }, FIN)), /VAT can only/)
  const a = await ok(send('/api/bank-rules', { name: 'DEWA bills', contains: 'dewa', direction: 'Money out', account: '6300', vat: true, memo: 'DEWA bill' }, FIN))
  const b = await ok(send('/api/bank-rules', { name: 'Salik top-ups', contains: 'salik, top up', direction: 'Money out', account: '6100', vat: false }, FIN))
  dewa = a.id; salik = b.id
  assert.deepEqual(a.contains, ['DEWA']); assert.deepEqual(b.contains, ['SALIK', 'TOP UP'])
  assert.equal(b.priority, a.priority + 1)
  await ok(send(`/api/bank-rules/${salik}/move`, { dir: -1 }, FIN))
  const list = (await ok(get('/api/bank-rules', FIN))) as Row[]
  assert.deepEqual(list.map(r => r.id).filter(x => x === dewa || x === salik), [salik, dewa])
  const e = await ok(send(`/api/bank-rules/${salik}`, { name: 'Salik', contains: 'SALIK', direction: 'Money out', account: '6100', vat: false, version: b.version }, FIN, 'PUT'))
  assert.deepEqual(e.contains, ['SALIK'])
  assert.equal((await send(`/api/bank-rules/${salik}`, { name: 'Salik', contains: 'SALIK', direction: 'Money out', account: '6100', version: b.version }, FIN, 'PUT')).statusCode, 409)
  assert.equal((await ok(send(`/api/bank-rules/${salik}/toggle`, {}, FIN))).active, false)
})

test('import: lines are read once; a line already in (same date and amount, narrative wrapped) is skipped', async () => {
  const lines = [
    { date: T, narrative: 'DEWA BILL PAYMENT 2004561237', amount: -1050 },
    { date: T, narrative: 'SALIK TOP UP 0551234567', amount: -200 },
    { date: T, narrative: 'BANK CHARGES NOV', amount: -26.25 },
    { date: T, narrative: '', amount: 0 },
  ]
  const r = await ok(send('/api/bank-feed/import', { account: '1110', format: 'CSV', lines }, FIN))
  assert.deepEqual(r, { added: 3, skipped: 1 })
  assert.match(await msg(send('/api/bank-feed/import', { account: '1110', format: 'CSV', lines: [{ date: T, narrative: 'DEWA BILL  PAYMENT 2004561237', amount: -1050 }] }, FIN)), /nothing new/)
  assert.match(await msg(send('/api/bank-feed/import', { account: '6300', lines }, FIN)), /bank account/)
})

test('match by rule: Dr utilities and VAT input, Cr bank; the rule counts it; the line is ticked on the reconciliation; twice is refused', async () => {
  const f = (await feed()).find(x => x.narrative.startsWith('DEWA'))!
  const u0 = await tb('6300'), v0 = await tb('1410'), b0 = await tb('1110')
  const r = await ok(send('/api/bank-feed/match', { items: [{ lineId: f.id, kind: 'rule', ruleId: dewa }] }, FIN))
  assert.match(r.matched[0].docNo, /^JV/)
  assert.equal((await tb('6300')) - u0, 1000); assert.equal((await tb('1410')) - v0, 50); assert.equal((await tb('1110')) - b0, -1050)
  const after = (await feed()).find(x => x.id === f.id)!
  assert.equal(after.matchedKind, 'rule')
  const rec = ((await ok(get('/api/bank-recs', FIN))) as Row[]).find(x => x.account === '1110')!
  assert.ok(rec.cleared.includes(after.matchedKey))
  assert.equal(((await ok(get('/api/bank-rules', FIN))) as Row[]).find(x => x.id === dewa)!.used, 1)
  assert.match(await msg(send('/api/bank-feed/match', { items: [{ lineId: f.id, kind: 'rule', ruleId: dewa }] }, FIN), 409), /already matched/)
  // a rule switched off, or one whose words are not in the narrative, does not book
  const s = (await feed()).find(x => x.narrative.startsWith('SALIK'))!
  assert.match(await msg(send('/api/bank-feed/match', { items: [{ lineId: s.id, kind: 'rule', ruleId: salik }] }, FIN), 409), /switched off/)
  assert.match(await msg(send('/api/bank-feed/match', { items: [{ lineId: s.id, kind: 'rule', ruleId: dewa }] }, FIN), 409), /does not fit/)
})

test('a bank charge and a book entry: together or not at all', async () => {
  const c = (await feed()).find(x => x.narrative.startsWith('BANK CHARGES'))!
  const s = (await feed()).find(x => x.narrative.startsWith('SALIK'))!
  // a journal already on the bank for the Salik top-up
  const j = await ok(send('/api/journals', { narration: 'Salik top-up', branchId: 'BR-DXB', date: T, lines: [{ account: '6100', debit: '200' }, { account: '1110', credit: '200' }] }, FIN))
  // a wrong amount stops the whole batch: the charge is not booked either
  const ch0 = await tb('6600')
  const bad = await send('/api/bank-feed/match', { items: [{ lineId: c.id, kind: 'charge' }, { lineId: s.id, kind: 'ledger', key: 'nope' }] }, FIN)
  assert.equal(bad.statusCode, 400)
  assert.equal(await tb('6600'), ch0)
  const r = await ok(send('/api/bank-feed/match', { items: [{ lineId: c.id, kind: 'charge' }, { lineId: s.id, kind: 'ledger', key: j.id }] }, FIN))
  assert.equal(r.matched.length, 2)
  assert.equal((await tb('6600')) - ch0, 26.25)
  const s2 = await ok(send('/api/bank-feed/import', { account: '1110', format: 'CSV', lines: [{ date: T, narrative: 'SALIK AGAIN', amount: -200 }] }, FIN))
  assert.equal(s2.added, 1)
  const again = (await feed()).find(x => x.narrative === 'SALIK AGAIN')!
  assert.match(await msg(send('/api/bank-feed/match', { items: [{ lineId: again.id, kind: 'ledger', key: j.id }] }, FIN), 409), /already matched/)
})

test('a receipt: money in settles the invoice it quotes; any extra is an advance', async () => {
  const inv = await ok(send('/api/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] }, OWN))
  const full = (await ok(get(`/api/sales-invoices/${inv.id}`, FIN))) as Row
  const total = Number(full.total)
  await ok(send('/api/bank-feed/import', { account: '1110', format: 'CSV', lines: [{ date: T, narrative: `TRF FROM CUSTOMER ${full.no ?? full.docNo}`, amount: total + 100 }] }, FIN))
  const f = (await feed()).find(x => x.narrative.includes('TRF FROM CUSTOMER'))!
  const r = await ok(send('/api/bank-feed/match', { items: [{ lineId: f.id, kind: 'receipt', invoiceId: inv.id }] }, FIN))
  assert.match(r.matched[0].docNo, /^RCT/)
  const after = (await ok(get(`/api/sales-invoices/${inv.id}`, FIN))) as Row
  assert.equal(Number(after.paid), total)
  assert.match(await msg(send('/api/bank-feed/match', { items: [{ lineId: f.id, kind: 'charge' }] }, FIN), 409), /already matched/)
})

test('who: finance and the owner change rules and match; sales, warehouse and HR cannot even see them', async () => {
  assert.equal((await get('/api/bank-rules', OWN)).statusCode, 200)
  for (const c of [SAL, WH, HR]) {
    assert.equal((await get('/api/bank-rules', c)).statusCode, 403)
    assert.equal((await get('/api/bank-feed', c)).statusCode, 403)
    assert.equal((await send('/api/bank-rules', { name: 'X', contains: 'A', direction: 'Money out', account: '6300' }, c)).statusCode, 403)
    assert.equal((await send('/api/bank-feed/import', { account: '1110', lines: [] }, c)).statusCode, 403)
  }
})
