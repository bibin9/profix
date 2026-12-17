import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import { today } from '../src/stock.js'

// Client notes 17 Dec: journal VAT on expense lines (6.1), a customer or supplier on AR / AP lines (6.2), a narration on
// each line (6.3), a recurring journal carrying all three (6.4), and the outstanding statement behind the profile's
// Statement button (2.1).
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!
})
after(async () => teardown?.())

type J = { statusCode: number; body: string; json: () => any } // eslint-disable-line @typescript-eslint/no-explicit-any
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } }) as Promise<J>
const post = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } }) as Promise<J>
const ok = async (r: Promise<J>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const jv = (lines: object[], extra: object = {}) => ({ narration: 'Client notes 17 Dec', branchId: 'BR-DXB', lines, ...extra })
const T = today()
const glLines = async (docNo: string) => ((await ok(get(`/api/gl?from=${T}&to=${T}`, FIN))) as { docNo: string; lines: { account: string; debit: string; credit: string; partyId: string | null; narration: string | null }[] }[]).find(j => j.docNo === docNo)!.lines

test('6.1 a taxable expense line: VAT goes to VAT Input on top of the net, and into box 9 of the VAT return', async () => {
  const before = await ok(get(`/api/reports/vat-return?from=${T}&to=${T}`, FIN))
  const r = await ok(post('/api/journals', jv([{ account: '6300', debit: '1000', taxCode: 'SR', narration: 'Office repairs' }, { account: '1110', credit: '1050' }]), FIN))
  assert.equal(r.total, '1050.00')
  const lines = await glLines(r.docNo)
  const vatAcc = lines.find(l => l.account !== '6300' && l.account !== '1110')!
  assert.equal(Number(vatAcc.debit), 50)
  const after = await ok(get(`/api/reports/vat-return?from=${T}&to=${T}`, FIN))
  assert.equal(Number(after.box9.amount) - Number(before.box9.amount), 1000)
  assert.equal(Number(after.box9.vat) - Number(before.box9.vat), 50)
  assert.ok(after.ledger.agrees, JSON.stringify(after.warnings))
})

test('6.1 a journal with VAT must balance with the VAT included; a tax code goes only on expense or asset lines', async () => {
  const bad = async (body: object) => { const r = await post('/api/journals', body, FIN); assert.equal(r.statusCode, 400, r.body); const e = r.json(); return (e.issues?.[0]?.message ?? e.message) as string }
  assert.match(await bad(jv([{ account: '6300', debit: '1000', taxCode: 'SR' }, { account: '1110', credit: '1000' }])), /must equal credits/)
  assert.match(await bad(jv([{ account: '6300', debit: '105' }, { account: '1110', credit: '100', taxCode: 'SR' }])), /cannot carry a tax code/)
  assert.match(await bad(jv([{ account: '1110', debit: '105' }, { account: '4000', credit: '100', taxCode: 'SR' }])), /tax code goes on an expense/)
  assert.match(await bad(jv([{ account: '6300', debit: '100', taxCode: 'RC' }, { account: '1110', credit: '105' }])), /reverse|tax code/i)
  assert.match(await bad(jv([{ account: '6300', debit: '100', taxCode: 'NOPE' }, { account: '1110', credit: '100' }])), /unknown tax code/)
})

test('6.2 an AR line names its customer: the amount is on that customer\'s statement; the wrong kind of party is refused', async () => {
  const bad = async (body: object) => { const r = await post('/api/journals', body, FIN); assert.equal(r.statusCode, 400, r.body); const e = r.json(); return (e.issues?.[0]?.message ?? e.message) as string }
  assert.match(await bad(jv([{ account: '1200', debit: '100' }, { account: '1110', credit: '100' }])), /needs the customer/)
  assert.match(await bad(jv([{ account: '1200', debit: '100', partyId: 's3' }, { account: '1110', credit: '100' }])), /choose a customer/)
  assert.match(await bad(jv([{ account: '6300', debit: '100', partyId: 'c1' }, { account: '1110', credit: '100' }])), /receivable or payable/)
  const out0 = await ok(get(`/api/statements/c1/outstanding?kind=customer&asOf=${T}`, FIN))
  const r = await ok(post('/api/journals', jv([{ account: '1200', debit: '250', partyId: 'c1', narration: 'Recharge of freight' }, { account: '4000', credit: '250' }]), FIN))
  const ar = (await glLines(r.docNo)).find(l => l.account === '1200')!
  assert.equal(ar.partyId, 'c1')
  const st = await ok(get(`/api/statements/c1?kind=customer&from=${T}&to=${T}`, FIN))
  assert.ok(st.lines.some((l: { debit: string }) => Number(l.debit) === 250), JSON.stringify(st.lines))
  // on account: it raises the ledger balance, not an open invoice
  const out1 = await ok(get(`/api/statements/c1/outstanding?kind=customer&asOf=${T}`, FIN))
  assert.equal(Number(out1.ledger) - Number(out0.ledger), 250)
  assert.equal(out1.open, out0.open)
  // a payable line names its supplier
  const ap = await ok(post('/api/journals', jv([{ account: '6300', debit: '80' }, { account: '2100', credit: '80', partyId: 's3' }]), FIN))
  assert.equal((await glLines(ap.docNo)).find(l => l.account === '2100')!.partyId, 's3')
})

test('6.3 each line keeps its own narration; the GL returns it', async () => {
  const r = await ok(post('/api/journals', jv([{ account: '6300', debit: '40', narration: 'Pantry supplies' }, { account: '1110', credit: '40', narration: 'Petty cash' }]), FIN))
  const lines = await glLines(r.docNo)
  assert.equal(lines.find(l => l.account === '6300')!.narration, 'Pantry supplies')
  assert.equal(lines.find(l => l.account === '1110')!.narration, 'Petty cash')
})

test('6.4 a recurring journal keeps the VAT code, the customer and the line narration, and posts them on each run', async () => {
  const bad = await post('/api/recurring', { name: 'Cleaning with VAT', kind: 'journal', frequency: 'Monthly', start: T, branchId: 'BR-DXB', journal: [{ account: '6300', debit: 200, taxCode: 'SR' }, { account: '1110', credit: 200 }] }, FIN)
  assert.equal(bad.statusCode, 400, bad.body)
  const r = await ok(post('/api/recurring', { name: 'Cleaning with VAT', kind: 'journal', frequency: 'Monthly', start: T, branchId: 'BR-DXB', memo: 'Monthly cleaning',
    journal: [{ account: '6300', debit: 200, taxCode: 'SR', narration: 'Cleaning contract' }, { account: '1110', credit: 210 }] }, FIN))
  const list = await ok(get('/api/recurring', FIN))
  const mine = (list.rows ?? list).find((x: { id: string }) => x.id === r.id)
  assert.equal(mine.journal[0].taxCode, 'SR'); assert.equal(mine.journal[0].narration, 'Cleaning contract')
  const run = await ok(post('/api/recurring/run-due', {}, FIN))
  const made = run.made.filter((m: { profile: string }) => m.profile === r.no)
  assert.equal(made.length, 1); assert.equal(made[0].total, '210.00')
  const lines = await glLines(made[0].docNo)
  assert.equal(lines.find(l => l.account === '6300')!.narration, 'Cleaning contract')
  assert.equal(lines.reduce((s, l) => s + Number(l.debit), 0), 210)
})

test('2.1 the outstanding statement: open documents add up, with ageing and what sits on account; same access as statements', async () => {
  const o = await ok(get(`/api/statements/c1/outstanding?kind=customer&asOf=${T}`, FIN))
  const sum = o.docs.reduce((s: number, d: { balance: string }) => s + Number(d.balance), 0)
  assert.equal(Number(o.open).toFixed(2), sum.toFixed(2))
  assert.equal((Object.values(o.aging) as string[]).reduce((s, v) => s + Number(v), 0).toFixed(2), sum.toFixed(2))
  assert.equal((Number(o.ledger) - Number(o.open)).toFixed(2), Number(o.onAccount).toFixed(2))
  assert.ok(o.docs.every((d: { days: number }) => d.days >= 0))
  assert.equal((await get(`/api/statements/s3/outstanding?kind=supplier&asOf=${T}`, FIN)).statusCode, 200)
  assert.equal((await get(`/api/statements/c1/outstanding?kind=customer`, OWN)).statusCode, 200)
  assert.equal((await get(`/api/statements/c1/outstanding?kind=customer`, SAL)).statusCode, 200)
  assert.equal((await get(`/api/statements/s3/outstanding?kind=supplier`, SAL)).statusCode, 403)
  assert.equal((await get(`/api/statements/c1/outstanding?kind=customer`, WH)).statusCode, 403)
  assert.equal((await get(`/api/statements/c1/outstanding?kind=supplier`, FIN)).statusCode, 404)
})
