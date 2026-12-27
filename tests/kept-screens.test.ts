import test from 'node:test'
import assert from 'node:assert/strict'
import { KEPT_SCREENS, arrive, leaving, openNext, panelsToReopen, type KeptScreen } from '../src/lib/keptScreens'

/* Back returns to the exact screen the user came from (26 Dec request): which screens are kept, and which one Back shows. */
type S = KeptScreen<{ kind: string; id?: string }, string>
const run = () => {
  let list = ['#/reports/home'], screens: S[] = [openNext(list[0], 1)]
  const at = (p: number) => list[p - 1]
  const move = (next: string[], panels: { kind: string; id?: string }[] = [], reports = {}) => { const left = leaving(screens, panels, reports, at); list = next; const r = arrive(left, next.at(-1)!, next.length, at); screens = r.screens; return r }
  return { move, now: () => screens, tab: (h: string) => { list = [...list.slice(0, -1), h] } }
}

test('Back shows the same screen again; the same address opened by a link is a new one', () => {
  const s = run()
  const orders = s.move(['#/reports/home', '#/sales/orders']).screens.at(-1)!
  s.move(['#/reports/home', '#/sales/orders', '#/sales/invoices'])
  const again = s.move(['#/reports/home', '#/sales/orders', '#/sales/invoices', '#/sales/orders'])
  assert.equal(again.back, undefined)
  assert.notEqual(again.screens.at(-1)!.key, orders.key)
  s.move(['#/reports/home', '#/sales/orders', '#/sales/invoices'])
  const r = s.move(['#/reports/home', '#/sales/orders'])
  assert.equal(r.back?.key, orders.key)
  assert.deepEqual(r.screens.map(x => x.hash), ['#/reports/home', '#/sales/orders'])
})

test('a screen left on another of its tabs, with its address changed, is still the one Back shows', () => {
  const s = run()
  const fs = s.move(['#/reports/home', '#/finance/financial-statements']).screens.at(-1)!
  s.tab('#/finance/financial-statements/pnl')
  s.move(['#/reports/home', '#/finance/financial-statements/pnl', '#/finance/ledger'])
  assert.equal(s.move(['#/reports/home', '#/finance/financial-statements/pnl']).back?.key, fs.key)
})

test('open records and report filters are noted on leaving; forms do not come back', () => {
  const s = run()
  s.move(['#/reports/home', '#/crm/customers'])
  s.move(['#/reports/home', '#/crm/customers', '#/finance/ledger'], [{ kind: 'invoice', id: 'i1' }], { ledger: 'then' })
  const r = s.move(['#/reports/home', '#/crm/customers'])
  assert.deepEqual(r.back?.panels, [{ kind: 'invoice', id: 'i1' }])
  assert.deepEqual(r.back?.reports, { ledger: 'then' })
  assert.deepEqual(panelsToReopen([{ kind: 'so', id: 'a' }, { kind: 'invoice-new' }, { kind: 'invoice', id: 'b' }]), [{ kind: 'so', id: 'a' }])
  assert.deepEqual(panelsToReopen(undefined), [])
})

test('only the newest few screens stay open', () => {
  const s = run()
  const list = ['#/reports/home']
  for (let i = 0; i < 20; i++) { list.push(`#/sales/p${i}`); s.move([...list]) }
  assert.equal(s.now().length, KEPT_SCREENS)
  assert.equal(s.now().at(-1)!.hash, '#/sales/p19')
})
