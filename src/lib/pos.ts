/* Point of sale for shops and showrooms: a till tied to a store warehouse, shifts with an opening float, quick sales
   by barcode or search with line discounts, cash and card (split allowed) with change, and a shift close that counts
   the drawer, banks the takings and books any difference to cash over/short. Each sale is a normal sales order,
   delivery and tax invoice for the walk-in customer, so stock, VAT and the ledger follow without a separate path.
   Ideas follow ERPNext's POS Profile, POS Opening and Closing Entry; the code is our own. */
import type { Data } from './types'
import { PostingError, balance, createSO, deliverSO, nextNo } from './engine'
import { ACC, addJournal, receiveCustomer } from './accounting'
import { audit } from './approvals'
import { VAT_RATE } from './engine'
import { addDays, round2, round4, today, uid } from './util'

const fail = (msg: string): never => { throw new PostingError(msg) }
export const POS_ACC = { till: '1130', overShort: '6610' } as const
export const WALK_IN = 'c-walkin'

export interface PosTerminal { id: string; name: string; wh: string }
export interface PosShift {
  id: string; no: string; terminalId: string; openedBy: string; openedOn: string; float: number; status: 'Open' | 'Closed'
  closedOn?: string; closedBy?: string; counted?: number; expected?: number; variance?: number; journalNo?: string
}
export interface PosLine { sku: string; qty: number; price: number; discPct?: number; /** 27 Dec (server): the batches it is sold from, where they are chosen */ batches?: import('./batchPick').OutBatch[] }
export interface PosSale {
  id: string; no: string; shiftId: string; date: string; invoiceId: string; customerId: string
  lines: { sku: string; qty: number; price: number; discPct: number; net: number }[]
  net: number; vat: number; total: number; cash: number; card: number; change: number; cardRef?: string; by: string
  /** Server mode (26 Dec): the discount on the whole bill and the round-off, part of the total */ docDiscount?: number; roundOff?: number
}

export const terminals = (d: Data) => d.posTerminals ?? []
export const openShift = (d: Data, terminalId: string) => (d.posShifts ?? []).find(s => s.terminalId === terminalId && s.status === 'Open')

export function startShift(d: Data, terminalId: string, float: number, by: string, date = today()): PosShift {
  const t = terminals(d).find(x => x.id === terminalId) ?? fail('Choose a till.')
  if (openShift(d, t.id)) fail(`${t.name} already has an open shift. Close it first.`)
  if (!(float >= 0)) fail('Enter the opening float counted in the drawer.')
  const s: PosShift = { id: uid('psh'), no: nextNo(d, 'SHIFT'), terminalId: t.id, openedBy: by, openedOn: date, float: round2(float), status: 'Open' }
  d.posShifts = [...(d.posShifts ?? []), s]
  audit(d, by, s.id, s.no, 'Shift opened', `${t.name} · float ${s.float.toFixed(2)}`)
  return s
}

/** Line and basket totals with discounts; prices are before VAT, as on the price list. A pack's price per piece (600 for a
 *  carton of 144) keeps its 4 decimals, as on the server: to the fils, that carton was charged 600.48. */
export function basket(lines: PosLine[], vatRate = VAT_RATE, adj: { docDisc?: number; roundOff?: number } = {}) {
  const ls = lines.filter(l => l.qty > 0).map(l => { const disc = Math.min(100, Math.max(0, l.discPct ?? 0)); const unit = (round2(l.price) === l.price ? round2 : round4)(l.price * (1 - disc / 100)); return { ...l, discPct: disc, unit, net: round2(unit * l.qty) } })
  const gross = round2(ls.reduce((s, l) => s + l.net, 0)), net = round2(gross - (adj.docDisc ?? 0)), vat = round2(net * vatRate)
  return { lines: ls, gross, net, vat, before: round2(net + vat), total: round2(net + vat + (adj.roundOff ?? 0)), discount: round2(ls.reduce((s, l) => s + l.qty * l.price - l.net, 0)) }
}

export function posSale(d: Data, p: { shiftId: string; lines: PosLine[]; cash: number; card: number; cardRef?: string; customerId?: string; maxDisc?: number; date?: string }, by: string): PosSale {
  const sh = (d.posShifts ?? []).find(s => s.id === p.shiftId) ?? fail('Open a shift first.')
  if (sh.status !== 'Open') fail(`${sh.no} is closed. Open a new shift.`)
  const t = terminals(d).find(x => x.id === sh.terminalId)!
  const b = basket(p.lines)
  if (!b.lines.length) fail('Scan or add at least one item.')
  const maxDisc = p.maxDisc ?? 15
  for (const l of b.lines) {
    const it = d.items.find(i => i.sku === l.sku) ?? fail(`Unknown item ${l.sku}.`)
    if (it.hasVariants) fail(`${l.sku} is a template with variants. Choose the size, colour or other variant.`)
    if ((l.discPct ?? 0) > maxDisc) fail(`Discount on ${l.sku} is above ${maxDisc}%. A manager must give it from Sales Orders.`)
    const have = balance(d, l.sku, t.wh)
    if (l.qty > have) fail(`Only ${Math.max(0, have)} × ${l.sku} in ${d.warehouses.find(w => w.id === t.wh)?.name}.`)
  }
  const cash = round2(Number(p.cash) || 0), card = round2(Number(p.card) || 0)
  if (cash < 0 || card < 0) fail('Payments cannot be negative.')
  if (card > b.total + 0.001) fail('The card amount is more than the bill. Put the rest in cash.')
  if (cash + card < b.total - 0.001) fail(`Short by ${(b.total - cash - card).toFixed(2)}. Take more cash or card.`)
  if (card > 0 && p.cardRef !== undefined && !/^\d{4,6}$/.test(p.cardRef.trim())) fail('Enter the card approval code from the terminal slip (4 to 6 digits).')
  const date = p.date ?? today()
  const customerId = p.customerId || WALK_IN
  const so = createSO(d, { customerId, wh: t.wh, lines: b.lines.map(l => ({ sku: l.sku, qty: l.qty, price: l.unit })), date, by })
  const inv = deliverSO(d, so.id, date)
  inv.posShiftId = sh.id; inv.dueDate = date
  // VAT is worked out on the whole basket at the till; keep the invoice in step with the receipt the customer holds
  const change = round2(cash + card - inv.total)
  const cashKept = round2(cash - change)
  if (card > 0) receiveCustomer(d, inv.id, card, ACC.bank, date)
  if (cashKept > 0.001) receiveCustomer(d, inv.id, round2(inv.total - inv.paid), POS_ACC.till, date)
  const sale: PosSale = { id: uid('pos'), no: nextNo(d, 'POS'), shiftId: sh.id, date, invoiceId: inv.id, customerId, lines: b.lines.map(l => ({ sku: l.sku, qty: l.qty, price: l.price, discPct: l.discPct ?? 0, net: l.net })), net: inv.net, vat: inv.vat, total: inv.total, cash: cashKept, card, change, ...(p.cardRef ? { cardRef: p.cardRef.trim() } : {}), by }
  d.posSales = [...(d.posSales ?? []), sale]
  audit(d, by, sale.id, sale.no, 'Till sale', `${inv.no} · ${sale.total.toFixed(2)} · cash ${cashKept.toFixed(2)}${card ? ` · card ${card.toFixed(2)}` : ''}`)
  return sale
}

/** What the drawer should hold and the day's numbers, for the X report (any time) and the Z report (at close). */
export function shiftSummary(d: Data, shiftId: string) {
  const sh = (d.posShifts ?? []).find(s => s.id === shiftId) ?? fail('Shift not found.')
  const sales = (d.posSales ?? []).filter(s => s.shiftId === sh.id)
  const sum = (k: 'net' | 'vat' | 'total' | 'cash' | 'card') => round2(sales.reduce((s, x) => s + x[k], 0))
  const items = new Map<string, { qty: number; net: number }>()
  for (const s of sales) for (const l of s.lines) { const x = items.get(l.sku) ?? { qty: 0, net: 0 }; x.qty += l.qty; x.net = round2(x.net + l.net); items.set(l.sku, x) }
  return { shift: sh, count: sales.length, net: sum('net'), vat: sum('vat'), total: sum('total'), cash: sum('cash'), card: sum('card'), expected: round2(sh.float + sum('cash')), avg: sales.length ? round2(sum('total') / sales.length) : 0, top: [...items].sort((a, b) => b[1].net - a[1].net).slice(0, 5).map(([sku, x]) => ({ sku, ...x })), sales }
}

/** Count the drawer and close: the takings (counted less the float kept for tomorrow) go to the bank; any difference is cash over or short. */
export function closeShift(d: Data, shiftId: string, counted: number, by: string, note = '', date = today()) {
  const s = shiftSummary(d, shiftId)
  const sh = s.shift
  if (sh.status !== 'Open') fail(`${sh.no} is already closed.`)
  if (!(counted >= 0)) fail('Enter the cash counted in the drawer.')
  const variance = round2(counted - s.expected)
  if (Math.abs(variance) > 50 && !note.trim()) fail(`The drawer is ${variance > 0 ? 'over' : 'short'} by ${Math.abs(variance).toFixed(2)}. Add a note before closing.`)
  const banked = round2(counted - sh.float)
  if (s.cash || variance) {
    const lines = [
      ...(banked > 0 ? [{ account: ACC.bank, debit: banked, credit: 0 }] : banked < 0 ? [{ account: ACC.bank, debit: 0, credit: -banked }] : []),
      ...(s.cash ? [{ account: POS_ACC.till, debit: 0, credit: s.cash }] : []),
      ...(variance < 0 ? [{ account: POS_ACC.overShort, debit: -variance, credit: 0 }] : variance > 0 ? [{ account: POS_ACC.overShort, debit: 0, credit: variance }] : []),
    ]
    if (lines.length >= 2) sh.journalNo = addJournal(d, { date, memo: `${sh.no} till takings banked${variance ? `, cash ${variance > 0 ? 'over' : 'short'} ${Math.abs(variance).toFixed(2)}` : ''}`, lines }, true).no
  }
  Object.assign(sh, { status: 'Closed', closedOn: date, closedBy: by, counted: round2(counted), expected: s.expected, variance })
  audit(d, by, sh.id, sh.no, 'Shift closed', `${s.count} sales · ${s.total.toFixed(2)} · counted ${counted.toFixed(2)} against ${s.expected.toFixed(2)}${note ? ` · ${note}` : ''}`)
  return sh
}

/* ---------------- demo data ---------------- */
export function seedPos(d: Data, T: string) {
  if (!d.customers.some(c => c.id === WALK_IN)) d.customers.push({ id: WALK_IN, code: 'C-WALK', name: 'Walk-in customer', contact: '', phone: '', email: '', city: 'Dubai', trn: '', creditDays: 0 })
  d.posTerminals = [{ id: 'till-1', name: 'Al Quoz showroom till', wh: 'WH-DXB-AQZ' }]
  d.posShifts = []; d.posSales = []
  const day = addDays(T, -1)
  const sh = startShift(d, 'till-1', 500, 'u2', day)
  const L = (sku: string, qty: number, discPct = 0): PosLine => ({ sku, qty, price: d.items.find(i => i.sku === sku)!.price, discPct })
  const sell = (lines: PosLine[], how: 'cash' | 'card') => {
    const tot = basket(lines).total
    try { posSale(d, { shiftId: sh.id, lines, cash: how === 'cash' ? Math.ceil(tot / 50) * 50 : 0, card: how === 'card' ? tot : 0, date: day }, 'u2') } catch { /* stock moved by other demo data */ }
  }
  sell([L('BLB-09', 6), L('EXT-04', 1)], 'cash')
  sell([L('LED-12', 4, 5)], 'card')
  sell([L('SWT-1G', 3), L('SKT-13A', 2)], 'cash')
  const sm = shiftSummary(d, sh.id)
  closeShift(d, sh.id, round2(sm.expected - 2), 'u2', '', day)
}
