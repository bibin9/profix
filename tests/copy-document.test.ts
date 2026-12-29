import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { copyOf, copyPerm, draftCopyPerm } from '../src/lib/copyDoc'
import type { Data } from '../src/lib/types'

/* 28 Dec, Copy on every saved document: every record of the sample company opens as a New form, or has no Copy. */
const ALL = { server: false, branches: 'all' as const }
const kinds: [string, (d: Data) => { id: string }[]][] = [
  ['enquiry', d => d.enquiries], ['quote', d => d.quotations], ['so', d => d.salesOrders], ['invoice', d => d.invoices], ['mr', d => d.materialRequests], ['rfq', d => d.rfqs], ['po', d => d.pos], ['bill', d => d.bills],
  ['transfer', d => d.transfers], ['ste', d => d.stockEntries ?? []], ['lcv', d => d.landedCosts ?? []], ['payment', d => d.payments], ['pdc', d => d.pdcs ?? []], ['journal', d => d.journals], ['claim', d => d.claims ?? []], ['bom', d => d.boms ?? []], ['wo', d => d.workOrders ?? []],
]
for (const [kind, of] of kinds) test(`every ${kind} of the sample company copies into a New form, and stays as it was`, async () => {
  const d = seedData(), was = JSON.stringify(d); let n = 0
  for (const r of of(d)) {
    if (!copyPerm({ kind, id: r.id }, d, false)) continue
    const s = await copyOf({ kind, id: r.id }, { data: d, ...ALL }) as { kind: string; copy?: { no: string; form: Record<string, unknown> }; id?: string }
    assert.match(s.kind, /-(new|pay)$/); assert.ok(s.copy?.no); assert.equal(s.id, undefined); n++
    // no number, date or outside reference of the old document
    for (const k of ['id', 'no', 'date', 'invDate', 'customerRef', 'chequeNo', 'chequeDate']) assert.ok(!(k in s.copy!.form), `${kind} copied ${k}`)
    assert.ok(!s.copy!.form.ref, `${kind} copied its reference`)
  }
  assert.equal(JSON.stringify(d), was, 'the old documents were changed')
  if (of(d).length && !['invoice', 'journal', 'bill', 'payment'].includes(kind)) assert.ok(n > 0, `no ${kind} could be copied`)
})
test('what can no longer be used, or is another branch\'s, is left out and said', async () => {
  const d = seedData(), so = d.salesOrders.find(s => s.lines.length > 1 && s.wh === 'WH-DXB-MAIN') ?? d.salesOrders.find(s => s.lines.length > 1)!
  d.items.find(i => i.sku === so.lines[0]!.sku)!.inactive = true
  const s = await copyOf({ kind: 'so', id: so.id }, { data: d, server: false, branches: ['BR-NONE'] }) as { copy: { form: { lines: unknown[]; wh?: string }; left: string[] } }
  assert.equal(s.copy.form.lines.length, so.lines.length - 1); assert.ok(!s.copy.form.wh)
  assert.ok(s.copy.left.some(x => x.includes(so.lines[0]!.sku))); assert.ok(s.copy.left.some(x => /not one of yours/.test(x)))
})
test('29 Dec: the cost centre of the document and of its lines is copied with it', async () => {
  const d = seedData(), ctx = { data: d, ...ALL }, so = d.salesOrders.find(s => s.lines.length > 1)!, po = d.pos.find(p => p.lines.length > 1)!, pr = d.purchaseReturns[0]
  type F = { copy: { form: { cc?: string; lines: { sku: string; cc?: string }[] } } }
  for (const [kind, r] of [['so', so], ['po', po]] as const) {
    r.costCentre = 'SALES'; r.lines[1]!.cc = 'HO'
    const f = (await copyOf({ kind, id: r.id }, ctx) as unknown as F).copy.form
    assert.equal(f.cc, 'SALES', kind); assert.equal(f.lines.find(l => l.sku === r.lines[1]!.sku)!.cc, 'HO', kind); assert.ok(!f.lines[0]!.cc, kind)
  }
  if (pr) { pr.costCentre = 'HO'; assert.equal((await copyOf({ kind: 'prn', id: pr.id }, ctx) as unknown as F).copy.form.cc, 'HO') }
})
test('no Copy on what the system makes, on a form, or on a draft made from an order', () => {
  const d = seedData(), auto = d.journals.find(j => j.auto)
  if (auto) assert.equal(copyPerm({ kind: 'journal', id: auto.id }, d, true), null)
  assert.equal(copyPerm({ kind: 'so-new' }, d, true), null); assert.equal(copyPerm({ kind: 'party', id: d.customers[0]!.id }, d, true), null)
  assert.equal(draftCopyPerm({ docType: 'invoice', form: { from: 'so1' } }), null)
  assert.deepEqual(draftCopyPerm({ docType: 'invoice', form: { customerId: 'c1' } }), ['sales', 'create'])
})
