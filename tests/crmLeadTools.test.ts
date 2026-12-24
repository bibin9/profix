import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { activities, leads, saveLead, convertLead } from '../src/lib/crm'
import { bulkLeads, importLeads, leadOf, mergeLeads, nameKey, phoneKey, similarTo } from '../src/lib/leadTools'

/* CRM stage 1, leads in the offline demo: the same rules as the server (server/tests/crm-leads.test.ts). */
const base = { company: '', designation: '', email: '', phone: '', city: 'Dubai', source: 'Website', rating: 'Warm' as const, owner: 'Aisha', estValue: 0 }
test('the same number however typed, the same TRN: one lead', () => {
  const d = seedData(); assert.equal(phoneKey('+971 50 123 4567'), phoneKey('0501234567')); assert.equal(nameKey('Gulf Lights Trading L.L.C'), 'gulf lights')
  const l = saveLead(d, { ...base, name: 'One Person', phone: '+971 50 999 1234', trn: '100123456712345', items: [{ sku: d.items[0].sku, qty: 3, note: '' }], followUp: '2030-01-02' }, 'u1')
  assert.ok(activities(d).some(a => a.related.id === l.id && a.due === '2030-01-02'))
  assert.throws(() => saveLead(d, { ...base, name: 'Two', phone: '0509991234' }, 'u1'), new RegExp(l.no))
  assert.throws(() => saveLead(d, { ...base, name: 'Two', email: 'a@b.example', trn: '100123456712345' }, 'u1'), new RegExp(l.no))
  assert.equal(saveLead(d, { ...l, name: 'One Renamed' }, 'u1').name, 'One Renamed')
  assert.ok(similarTo(d, { company: d.customers.find(c => !c.internal)!.name, phone: '' }).some(s => s.kind === 'customer'))
})
test('a sheet: errors per row, good rows added; bulk; merge; convert with products', () => {
  const d = seedData(), before = leads(d).length, sku = d.items.find(i => i.price > 0 && !i.inactive)!.sku
  const r = importLeads(d, [{ line: 2, values: { name: 'Sheet A', phone: '0551112222', products: sku, partyType: 'Individual' } }, { line: 3, values: { name: 'Sheet B', phone: '+971551112222' } }, { line: 4, values: { name: 'Sheet C', email: 'c@c.example', source: 'Moon' } }], 'u1')
  assert.deepEqual(r.map(x => x.ok), [true, false, false]); assert.equal(leads(d).length, before + 1)
  const a = leads(d).find(l => l.name === 'Sheet A')!, b = saveLead(d, { ...base, name: 'B', email: 'b@b.example', estValue: 500, notes: 'x', followUp: '2030-01-03' }, 'u1')
  assert.deepEqual(bulkLeads(d, [a.id, 'none'], { owner: 'Rohan', status: 'Qualified' }, 'u1').map(x => x.ok), [true, false]); assert.equal(a.owner, 'Rohan')
  const m = mergeLeads(d, a.id, b.id, ['name'], 'u1'); assert.equal(m.name, 'B'); assert.equal(m.estValue, 500); assert.equal(m.phone, '0551112222'); assert.equal(leadOf(d, b.id)!.id, a.id)
  assert.ok(activities(d).some(x => x.related.id === a.id && x.due === '2030-01-03'))
  const c = convertLead(d, a.id, { deal: { title: '', amount: 0, stage: 'Qualified', expectedClose: '2030-02-01', wh: 'WH-DXB-MAIN', items: true } }, 'u1')
  assert.equal(c.deal!.lines.length, 1); assert.equal(c.customer.name, 'B')
})
