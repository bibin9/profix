import { useEffect, useRef, useState } from 'react'
import { useApp } from './store'
import { invoiceLines } from './engine'
import { api } from './server'
import type { Data, Item, LineDisc, LineUnit } from './types'
import { round4 } from './util'

/*
 * 27 Dec (client): choosing a customer on a sale fills each line with the price that customer last paid for the item, and
 * choosing a supplier on a purchase fills it with the price last paid to that supplier. It is only where the line starts:
 * the price stays open to change.
 *
 * - The price is net, per the item's stock unit, after the line's own discount, so no discount is added to it. A discount given on
 *   the whole document was for that document, and is left out.
 * - A pack that was sold or bought before takes its own last price. A price from another unit is used only when neither unit
 *   has a price of its own on the item (a carton at a carton price says nothing about one piece).
 * - In a document of the same foreign currency the price is the same in that currency, whatever the rate is today.
 */
export interface LastPrice { price: number; date: string; doc: string; uom: string; currency?: string; docPrice?: number }
/** The last prices of one party: by item, newest first, one for each unit it was traded in. */
export type PriceBook = Map<string, LastPrice[]>

const newer = (a: LastPrice, b: LastPrice) => b.date.localeCompare(a.date) || b.doc.localeCompare(a.doc)
const put = (book: PriceBook, sku: string, r: LastPrice) => {
  if (!(r.price > 0)) return // a free sample is not a price
  const rows = book.get(sku)
  if (!rows) { book.set(sku, [r]); return }
  const k = rows.findIndex(x => x.uom === r.uom)
  if (k < 0) rows.push(r); else if (newer(r, rows[k]!) < 0) rows[k] = r
}
const sorted = (book: PriceBook) => { for (const rows of book.values()) rows.sort(newer); return book }
const fxPart = (price: number, fx?: { currency: string; rate: number }) => fx && fx.rate > 0 ? { currency: fx.currency, docPrice: Math.round(price / fx.rate * 10000) / 10000 } : {}

/** What a customer last paid, from the invoices (and the sales history brought from Tally) this user can see. */
export function customerBook(d: Data, customerId: string): PriceBook {
  const book: PriceBook = new Map(), own = new Map(d.items.map(i => [i.sku, i.uom])), packed = new Set(d.items.filter(i => i.uoms?.some(u => u.price != null)).map(i => i.sku))
  for (const inv of d.invoices) if (inv.customerId === customerId) for (const l of invoiceLines(d, inv) as ({ sku: string; qty: number; price: number } & LineDisc & LineUnit)[]) if (l.qty > 0) {
    // 1 CTN 1 BOX, each at its own price: what that comes to per piece is not the price of a piece
    if (l.mix && packed.has(l.sku)) continue
    const price = round4(l.price + (l.docShare ?? 0) / l.qty)
    put(book, l.sku, { price, date: inv.date, doc: inv.no, uom: l.uom ?? own.get(l.sku) ?? '', ...fxPart(price, inv.fx) })
  }
  for (const h of d.salesHistory ?? []) if (h.customerId === customerId && h.qty > 0) put(book, h.sku, { price: Math.round(h.amount / h.qty * 10000) / 10000, date: h.date, doc: `Tally ${h.voucherNo}`, uom: own.get(h.sku) ?? '' })
  return sorted(book)
}
/** The demo's own: what was last paid to a supplier, from the purchase orders that were issued. */
export function supplierBook(d: Data, supplierId: string): PriceBook {
  const book: PriceBook = new Map(), own = new Map(d.items.map(i => [i.sku, i.uom]))
  for (const po of d.pos) if (po.supplierId === supplierId && !po.draft && !po.cancelled) for (const l of po.lines)
    if (l.qty > 0) put(book, l.sku, { price: l.cost, date: po.date, doc: po.no, uom: l.uom ?? own.get(l.sku) ?? '', ...fxPart(l.cost, po.fx) })
  return sorted(book)
}

/** The last price for an item in the unit a line is in. */
export function lastPriceIn(book: PriceBook | undefined, it: Item | undefined, uom?: string): LastPrice | undefined {
  const rows = it && book?.get(it.sku)
  if (!rows) return undefined
  const u = uom ?? it.uom, same = rows.find(r => r.uom === u)
  if (same) return same
  const priced = (x: string) => x !== it.uom && it.uoms?.find(k => k.uom === x)?.price != null
  return priced(u) ? undefined : rows.find(r => !priced(r.uom))
}
/** That price in the company's currency for a document in fx: the same figure in the document's currency when it was in it before. */
export const lastPriceFor = (r: LastPrice, fx?: { currency: string; rate: number }) =>
  Math.round((fx && fx.rate > 0 && r.docPrice != null && r.currency === fx.currency ? r.docPrice * fx.rate : r.price) * 10000) / 10000

interface SLast { sku: string; uom: string; price: string; date: string; docNo: string; currency: string | null; fxRate: string | null }
const asked = new Map<string, { at: number; data: Data; p: Promise<PriceBook> }>()
/** The server's: bills count as well as orders, which the screens do not hold line by line. One request per supplier, not per line. */
function supplierBookOnServer(d: Data, supplierId: string): Promise<PriceBook> {
  const had = asked.get(supplierId)
  if (had && had.data === d && Date.now() - had.at < 30_000) return had.p
  const p = api<{ rows: SLast[] }>('GET', `/last-prices/purchase?supplierId=${encodeURIComponent(supplierId)}`).then(r => {
    const book: PriceBook = new Map()
    for (const x of r.rows) put(book, x.sku, { price: Number(x.price), date: x.date, doc: x.docNo, uom: x.uom, ...(x.currency ? fxPart(Number(x.price), { currency: x.currency, rate: Number(x.fxRate ?? 0) }) : {}) })
    return sorted(book)
  })
  asked.set(supplierId, { at: Date.now(), data: d, p })
  // a role that may not see purchase prices, or a lost connection: the form keeps the price it started with
  p.catch(() => { if (asked.get(supplierId)?.p === p) asked.delete(supplierId) })
  return p
}
const none: PriceBook = new Map()
const books = new WeakMap<Data['invoices'] | Data['pos'], Map<string, PriceBook>>()
const local = (d: Data, side: 'sell' | 'buy', party: string) => {
  const key = side === 'sell' ? d.invoices : d.pos
  let m = books.get(key); if (!m) books.set(key, m = new Map())
  let b = m.get(party); if (!b) m.set(party, b = side === 'sell' ? customerBook(d, party) : supplierBook(d, party))
  return b
}

/** The last prices of the customer (sell) or supplier (buy) on a form. ready is false while the supplier's are on their way. */
export function useLastPrices(side: 'buy' | 'sell' | 'stock', party: string | undefined): { book: PriceBook; ready: boolean } {
  const { idx, server } = useApp()
  const remote = server && side === 'buy' && !!party
  const [got, setGot] = useState<{ party: string; book: PriceBook }>()
  const data = useRef(idx.data)
  useEffect(() => { data.current = idx.data })
  useEffect(() => {
    if (!remote) return
    let on = true
    const done = (book: PriceBook) => { if (on) setGot({ party: party!, book }) }
    supplierBookOnServer(data.current, party!).then(done, () => done(none))
    return () => { on = false }
  }, [remote, party])
  if (!party || side === 'stock') return { book: none, ready: true }
  if (!remote) return { book: local(idx.data, side, party), ready: true }
  return got?.party === party ? { book: got.book, ready: true } : { book: none, ready: false }
}

/** Is this what the customer last paid for the item? Their standing discount is in it already. */
export const isLastSold = (d: Data, customerId: string | undefined, it: Item | undefined, price: number, uom?: string) => {
  const r = customerId ? lastPriceIn(local(d, 'sell', customerId), it, uom) : undefined
  return !!r && Math.abs(lastPriceFor(r) - price) < 0.00005
}
