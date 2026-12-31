import { barcodesOf } from '../lib/barcodes'
import { ItemCols, ItemFacts, ItemHeads } from '../components/ItemFacts'
import { ItemLink } from '../components/ProfileLink'
import { BatchBoxes, LotGapNote } from '../components/BatchBoxes'
import { lotGap, type Lot } from '../lib/lots'
import { BatchPick } from '../components/BatchPick'
import type { OutBatch } from '../lib/batchPick'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactElement } from 'react'
import { MasterSelect, WrapSelect } from '../components/MasterSelect'
import { LazyOptions } from '../components/LazyOptions'
import { ADD_MANY_EVENT, CATEGORY_EVENT, LEAVE_EVENT } from '../components/SelectSearch'
import { Trash2, Plus, Minus, MoreHorizontal, ListPlus, ListChecks, Lock, BetweenHorizontalStart, AlertTriangle } from 'lucide-react'
import { ItemPicker, type Basket, type PickEntry } from '../components/ItemPicker'
import { useApp } from '../lib/store'
import { backspaceLeaves, byMouse, clearsAndLeaves, emptyBox, fieldsOf, goBack, goTo, isField, isInsertKey, isRemoveKey, leaveLines, onLineButton, onTouch, roomBelow, spacePresses } from '../lib/gridKeys'
import { useLineUndo } from '../lib/lineUndo'
import { namedLikeDiscount } from '../lib/itemChecks'
import { getLang, t as tr, tf as tfsel, tAccount, tMemo } from '../lib/i18n'
import { SERVER } from '../lib/server'
import { journalFor, postingsOf } from '../lib/accounting'
import { footRoom } from '../lib/docFacts'
import { Btn, Modal } from '../components/ui'
import { FootSaving } from '../components/footSaving'
import { SelCheck } from '../components/Selection'
import { pageState, removeLines, restoreLines, setMany, toggle } from '../lib/selection'
import { fmtAED, fmtDate, fmtQty, currencyCode } from '../lib/util'
import { DescInput, WithTax } from '../components/LinePrice'
import { priceRate, useItemRate } from '../lib/priceTax'
import { CustomerPriceTag, LastPriceTag } from '../components/CustomerPriceTag'
import { customerPriceOn, customerPriceList } from '../lib/engine'
import { fmtFx } from '../lib/currency'
import { jumpText, priceJump } from '../lib/priceJump'
import { lastPriceFor, lastPriceIn, useLastPrices } from '../lib/lastPrices'
import type { CatNode, Item } from '../lib/types'
import { itemFindText } from '../lib/itemFind'
import { toPlain } from '../lib/richText'
import { TaxCodeSelect } from '../components/TaxCodeSelect'
import { lineInclVat, rateOf, type TaxCodeRow } from '../lib/taxCodes'
import { addToLine, compound, compoundHint, docUnit, factorOf, findByCode, growChars, growOnFocus, mixPrice, mixQty, nestedLabel, parseQty, qtyTip, unitDef, unitPrice, unitsOf } from '../lib/units'

/** A document line. qty is always in the item's stock unit and amount is per stock unit; uom is the unit it was
 *  entered in (BOX, CTN …) and mix shows the quantity as mixed units ("2 CTN 3 BOX 5 PCS"). */
export interface EditLine { sku: string; qty: number; amount?: number; uom?: string; mix?: boolean; disc?: number
  /** BRD v1.3, stream E: the tax code chosen for the line. Blank: the line's default (taxCol.defaultFor), as the server gives it. */
  tax?: string
  /** 25 Dec (client): the description on this document's line. Not set: the item master's. */
  desc?: string
  /** 29 Dec: the line's own cost centre, when it is not the document's (CostCentreField). */
  cc?: string
  /** 27 Dec: the batch the line comes into stock with, on forms that bring goods in (LineEditor's lots). */
  lot?: Lot
  /** 27 Dec: the batches the line is sold from, on forms that sell (LineEditor's picks). */
  batches?: OutBatch[] }

export function findItem(items: Item[], code: string): Item | undefined {
  return findByCode(items, code)?.it
}

/** What to save about how a line was typed in: the pack, or that it was mixed units, and its own description. */
export const lineUnit = (l: Pick<EditLine, 'uom' | 'mix' | 'desc'>) => ({ ...(l.mix ? { mix: true } : l.uom ? { uom: l.uom } : {}), ...lineDesc(l) })
export const lineDesc = (l: Pick<EditLine, 'desc'>) => (l.desc ? { desc: l.desc } : {})
/** A saved line's quantity as it was entered: "3 BOX" or "2 CTN 3 BOX 5 PCS", with the stock-unit total underneath. */
export function QtyShown({ sku, qty, uom, mix, unit }: { sku: string; qty: number; uom?: string; mix?: boolean; unit?: boolean }) {
  const { idx } = useApp()
  const it = idx.items.get(sku)
  const f = factorOf(it, uom)
  if (!it || (!mix && f === 1)) return <>{fmtQty(qty)}{unit && it ? ` ${it.uom}` : ''}</>
  const main = !mix && qty % f === 0 ? `${qty / f} ${uom}` : compound(it, qty)
  return <span className="qty-shown"><b>{main}</b><small className="muted">{fmtQty(qty)} {it.uom}</small></span>
}

const MIX = '__mix__'
/** The Add item list of a document's lines (stream J, BR-50 and BR-69): every item, with what the chosen store has.
 *  Drawn again only when the items, that stock or the language change, so typing in a 200-line document stays quick. */
const AddItemSelect = memo(function AddItemSelect({ choices, avail, nodes, onPick, onKeyDown, insight, cats, wh, newLine }: { /** the picker on the new line at the end of the lines (28 Dec) */ newLine?: boolean; wh?: string; insight?: string; cats?: string; items: Item[]; choices: Item[]; nodes?: CatNode[]; avail?: (number | undefined)[]; availKey: string; lang: string; onPick: { current: (v: string, searched?: string, scanned?: boolean) => void }; onKeyDown: { current: (e: React.KeyboardEvent<HTMLSelectElement>) => void } }) {
  // 17 Dec: the scan box is gone from the lines; Add item takes the whole row. A barcode or SKU typed (or scanned) into it
  // finds the item by its SKU and barcodes (keys); what was typed comes back with the pick, so a carton's barcode adds a carton
  const searched = useRef(''), scanned = useRef(false)
  return (
    <MasterSelect kind="item" value="" data-wh={wh || undefined} data-insight={insight || undefined} data-multi="" data-cats={cats || undefined} data-new-line={newLine ? '' : undefined} aria-label={tr(newLine ? 'Item for the new line' : 'Add item')} title={tr('Pick an item, or type or scan its barcode or SKU and press Enter. F2: Find items')} data-type-opens=""
      onInput={e => { searched.current = e.currentTarget.dataset.searched ?? ''; scanned.current = e.currentTarget.dataset.scanned === '1' }} onKeyDown={e => onKeyDown.current(e)}
      onChange={v => { const q = searched.current; searched.current = ''; onPick.current(v, q, scanned.current) }} testid={newLine ? 'line-new-item' : 'line-add-item'}>
      <option value="">{tr('Add item…')}</option><LazyOptions value="" options={choices.map((i, k) => { const n = avail?.[k]; return { value: i.sku, label: `${i.sku} · ${i.name}${n != null ? ` · ${fmtQty(n)} ${tr('available')}` : ''}`, keys: [i.sku, ...barcodesOf(i).map(b => b.barcode)].join(' '), find: itemFindText(i, nodes) || undefined } })} />
    </MasterSelect>
  )
}, (a, b) => a.items === b.items && a.nodes === b.nodes && a.choices.length === b.choices.length && a.availKey === b.availKey && a.lang === b.lang && a.onPick === b.onPick && a.onKeyDown === b.onKeyDown && a.insight === b.insight && a.cats === b.cats && a.wh === b.wh)
/** Line entry. A barcode or SKU typed or scanned into Add item finds the item; Enter adds it (17 Dec: no separate scan box). A carton's own barcode
 *  adds a carton. Each line can be entered in any of the item's units, or as mixed units. */
/** BR-98: what a line of a saved document may no longer change (see LineEditor's locks). */
export interface LineLock { keep?: boolean; price?: boolean; unit?: boolean; all?: boolean; minQty?: number; note?: string }
export function LineEditor({ lines, onChange, amountLabel, defaultAmount, defaultDisc, info, side = 'stock', withDisc, withNet, withVat, fx, stockAt, pick, pickRefused, rateTools, taxCol, locks, party, priceOf, wh, lots, picks, startsFilled }: {
  /** 27 Dec: the lines are sold from the warehouse in wh, so an item tracked by batch can be sold from the batch chosen under its quantity. */
  picks?: boolean
  /** The form filled in the lines it opens with (an order started from Low Stock), so they take the last price too; a saved document's own never change. */
  startsFilled?: boolean
  /** 27 Dec: the lines bring goods into stock, so an item tracked by batch asks for its batch number and expiry under the quantity. */
  lots?: boolean
  /** The document's own warehouse: named first on each item in Add item (client, 26 Dec). */
  wh?: string
  lines: EditLine[]; onChange: (l: EditLine[]) => void; amountLabel?: string
  /** The price a new line starts at when the customer or supplier has no last price for the item (27 Dec), per the item's own unit. uom: the unit the line is in (a customer price may be set for it, BR-103). */
  defaultAmount?: (it: Item, uom?: string) => number
  /** BR-103: whose customer prices apply and on which date: each line whose item has one shows "Customer price until …". */
  priceOf?: { customerId?: string; date?: string }
  /** Only these items can be added, from the picker or by scanning (a transfer takes stock items only: round 3). */
  pick?: (it: Item) => boolean
  /** What the scanner says when it finds an item that pick leaves out. */
  pickRefused?: (it: Item) => string
  /** Show a discount % column and the net line value (sales documents). */
  withDisc?: boolean
  /** The customer's default discount % (21 Dec, stationery checklist 2.6): filled on each new line, still changeable. */
  defaultDisc?: number
  /** Show the net line value without a discount column (the purchase bill with items, 16 Dec). */
  withNet?: boolean
  /** Client list 23 Dec (QT-04): each line's amount with its own VAT, after the tax code (sales documents). */
  withVat?: boolean
  info?: (sku: string, qty: number) => React.ReactNode
  /** Small tools beside a line's rate, such as the price history icon (BRD v1.2, BR-52): never a second row. */
  rateTools?: (sku: string) => React.ReactNode
  /** The document's customer (sell) or supplier (buy), for the smart item preview in Add item and Find items (21 Dec). */
  party?: string
  /** Stock to show beside each item in the Add item picker, e.g. what the chosen store has (UX review 11 Dec, problem 11). */
  stockAt?: (sku: string) => number | undefined
  /** buy: purchase documents start in the item's buying unit; sell: sales documents in its selling unit (at that unit's price). */
  side?: 'buy' | 'sell' | 'stock'
  /** The document is in a foreign currency: prices are typed and shown in it, and kept in AED at the rate. */
  fx?: { currency: string; rate: number }
  /** BRD v1.3, stream E (BR-91, BR-97, BR-99): a Tax code column. Each line shows its default code until one is chosen;
   *  locked shows the code without a choice (an overseas supplier is always reverse charge). */
  taxCol?: { all: TaxCodeRow[]; choices: TaxCodeRow[]; defaultFor: (it: Item | undefined, sku: string) => string; locked?: boolean }
  /** BR-98: what a saved line may no longer change (a purchase order changed after receipt). keep: it cannot be removed;
   *  price: its price and discount stay; unit: its unit stays; all: nothing on it changes; minQty: the lowest quantity it
   *  may take, in stock units; note: why, under the item. Left out, every line is open as before. */
  locks?: (sku: string) => LineLock | undefined
}) {
  const fr = fx && fx.rate > 0 ? fx.rate : 1, cur = fx && fx.rate > 0 ? fx.currency : currencyCode()
  const money = (aed: number) => (cur === currencyCode() ? fmtAED(aed) : fmtFx(aed / fr, cur))
  const { idx, toast, server } = useApp()
  const itemRate = useItemRate(side, party ?? priceOf?.customerId)
  const rateFor = (l: EditLine) => taxCol ? priceRate(taxCol.all, taxCol.locked ? taxCol.defaultFor(idx.items.get(l.sku), l.sku) : l.tax ?? taxCol.defaultFor(idx.items.get(l.sku), l.sku)) : itemRate(l.sku, l.tax)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const fOf = (l: EditLine) => factorOf(idx.items.get(l.sku), l.mix ? undefined : l.uom)
  /** per-stock-unit amount for a line in unit u: a sales line in a unit with its own price uses that price */
  const amountIn = (it: Item, u: string, base: number | undefined) => {
    const f = factorOf(it, u)
    if (side === 'sell' && base != null && f > 1 && base === it.price && it.uoms?.find(x => x.uom === u)?.price != null) return Math.round(unitPrice(it, u) / f * 10000) / 10000
    return base
  }
  /* client notes 17 Dec (1.1): Insert. "Insert line above" on a line (or the Insert key in it) marks where the next item goes;
   * the next item scanned, picked or found goes in above that line instead of at the bottom. One line per item stays the
   * rule: an item already on the document still has its quantity added to its own line. */
  const [insertAt, setInsertAt] = useState<number | null>(null)
  const at = insertAt != null && insertAt < lines.length ? insertAt : null
  // a line added or removed some other way ends the insert, so it never lands above the wrong line
  useEffect(() => { setInsertAt(null) }, [lines.length])
  // 27 Dec (client): a line starts at the price this customer last paid for the item, or that was last paid to this supplier,
  // and stays open to change. The customer's own fixed price (BR-103), agreed for a period, comes first; with no last price
  // the form's own default, as before.
  const partyId = party ?? priceOf?.customerId
  const last = useLastPrices(defaultAmount ? side : 'stock', partyId)
  /** What a line starts from: kept from one render to the next, to know a line still at what the customer or supplier before gave it. */
  const now = { partyId, book: last.book, fx, disc: withDisc ? defaultDisc : undefined, base: defaultAmount, date: priceOf?.date, list: priceOf ? customerPriceList(idx.data, partyId)?.list.id : undefined }
  type Terms = typeof now
  const unitOf = (l: EditLine) => l.mix ? undefined : l.uom
  const fixed = (c: Terms, sku: string, uom?: string) => side === 'sell' && priceOf ? customerPriceOn(idx.data, c.partyId, sku, c.date, uom) : undefined
  const lastRow = (c: Terms, it: Item, uom?: string) => {
    const r = c.partyId && !fixed(c, it.sku, uom) ? lastPriceIn(c.book, it, uom) : undefined
    // a sale at an agreed price whose period is over: lines start from the price list again, as the Customer prices screen says
    const then = r && side === 'sell' ? customerPriceOn(idx.data, c.partyId, it.sku, r.date, r.uom) : undefined
    return then && Math.abs(then.perBase - r!.price) < 0.00005 ? undefined : r
  }
  const lastOf = (c: Terms, it: Item, uom?: string) => { const r = lastRow(c, it, uom); return r && lastPriceFor(r, c.fx) }
  const priceIn = (c: Terms, it: Item, uom?: string) => c.base ? lastOf(c, it, uom) ?? amountIn(it, uom ?? it.uom, c.base(it, uom)) : undefined
  /** The same for each of the item's units: what one stock unit sells for in it. Purchase and stock lines keep the cost they have. */
  const packPrice = (c: Terms, it: Item) => side === 'sell' && c.base ? (u: string) => priceIn(c, it, u) : undefined
  /** What a whole line starts from; mixed units (1 CTN 1 BOX) are each at their own price. */
  const linePrice = (c: Terms, l: EditLine, it: Item) => { const own = l.mix ? packPrice(c, it) : undefined; return own ? mixPrice(it, l.qty, own) : priceIn(c, it, unitOf(l)) }
  // the customer's default discount % (stationery checklist 2.6) starts each new line; not one at the customer's own fixed price
  // (BR-103), nor at the price they last paid, which has its discount in it already
  /** UAT 31 Dec: a price far from the last one (or from the cost or selling price, with no last one): said under the lines, never a stop. */
  const jumpOf = (l: EditLine) => {
    const it = idx.items.get(l.sku)
    if (!it || !amountLabel || !defaultAmount || side === 'stock' || !l.qty || fixed(now, l.sku, unitOf(l))) return null
    const was = lastOf(now, it, unitOf(l)), from = was ? 'last' as const : side === 'buy' ? 'cost' as const : 'price' as const
    const then = was ?? linePrice(now, l, it), j = priceJump(l.amount, then)
    return j && { ...j, from, then: then! }
  }
  const discOf = (c: Terms, it: Item, uom?: string, own = true) => c.disc && c.disc > 0 && !fixed(c, it.sku, uom) && !(own && lastRow(c, it, uom)) ? c.disc : undefined
  const same = (a?: number, b?: number) => a === b || (a != null && b != null && Math.abs(a - b) < 0.00005)
  /** what this form filled in, by item: a line at any other price was typed, or is a saved document's own, and keeps it */
  const filled = useRef(new Map<string, number | undefined>(startsFilled ? lines.map(l => [l.sku, l.amount]) : []))
  const ours = (l: EditLine) => filled.current.has(l.sku) && same(l.amount, filled.current.get(l.sku))
  const start = (it: Item, uom?: string) => { const amount = priceIn(now, it, uom), disc = discOf(now, it, uom); filled.current.set(it.sku, amount); return { amount, ...(disc ? { disc } : {}) } }
  // 22 Dec: the customer chosen or changed after the items: a line still at the last customer's price and standing discount
  // (or at the standard price, before one was chosen) takes the new customer's; a price or discount typed on the line stays.
  // A saved document or draft opened again keeps its own. 27 Dec: the same on a purchase for the supplier, whose last prices
  // come from the server a moment after they are chosen.
  const linesBox = useRef<HTMLDivElement>(null)
  const history = useLineUndo(lines, onChange, linesBox, { empty: () => focusAdd(), after: () => { setUndo(null); setDraft({}) } })
  const terms = useRef(now), due = useRef(!!startsFilled), before = useRef(lines)
  useEffect(() => {
    const was = terms.current
    const changed = was.partyId !== now.partyId || was.disc !== now.disc || was.list !== now.list
    // lines put on together with the party (a supplier's bill read from its file) are at that paper's own prices
    if (changed && defaultAmount) for (const l of lines) if (before.current.includes(l)) { const it = idx.items.get(l.sku); if (it && !ours(l) && same(l.amount, linePrice(was, l, it))) filled.current.set(l.sku, l.amount) }
    terms.current = now; before.current = lines
    due.current ||= changed || !last.ready
    if (!due.current || !last.ready) return
    due.current = false
    if (!defaultAmount || side === 'stock' || !lines.length) return
    const next = lines.map(l => {
      const it = idx.items.get(l.sku), lk = locks?.(l.sku), u = unitOf(l)
      if (!it || lk?.all || lk?.price) return l
      const mine = ours(l), patch: Partial<EditLine> = {}
      if (withDisc && side === 'sell' && [discOf(was, it, u, mine), discOf(was, it, u, false)].some(x => (x ?? 0) === (l.disc ?? 0))) patch.disc = discOf(now, it, u, mine)
      if (mine) { patch.amount = linePrice(now, l, it); filled.current.set(l.sku, patch.amount) }
      return same(patch.amount, mine ? l.amount : undefined) && (!('disc' in patch) || patch.disc === l.disc) ? l : { ...l, ...patch }
    })
    if (next.some((l, i) => l !== lines[i])) { history.current.clear(); onChange(next) } // Ctrl+Z does not go back to another customer's prices
  }) // every render: it acts only when the party, their discount or their price list is not what it was, or their last prices came
  const placed = (base: EditLine[], fresh: EditLine[]) => at == null ? [...base, ...fresh] : [...base.slice(0, at), ...fresh, ...base.slice(at)]
  /** A line priced again as packs are added to it: still one this form filled in, if it was. */
  const repriced = (was: EditLine, l: EditLine) => { if (ours(was)) filled.current.set(l.sku, l.amount); return l }
  /** more of an item already on the document; a saved line whose unit may not change is only counted up (BR-98) */
  const more = (l: EditLine, it: Item, u: string, n: number): EditLine => { const lk = locks?.(l.sku); return lk?.unit || lk?.all ? { ...l, qty: l.qty + n * factorOf(it, u) } : repriced(l, addToLine(l, it, u, n, lk?.price ? undefined : packPrice(now, it))) }
  /* 28 Dec (client: "they use the mouse very rarely"): an item picked puts the cursor in its line's description, Tab goes on to
   * the quantity, and Enter starts a new line at the end with its item list open. A scanner's barcode leaves the cursor where the
   * next one goes. Phones keep their own way (lib/gridKeys). */
  const [newLine, setNewLine] = useState(false)
  /** The line just picked: Enter on it starts the next, wherever it is; `own`: this pick made it, so Backspace may take it off. */
  const fresh = useRef<{ sku: string; own: boolean } | null>(null)
  const goLine = (sku: string) => {
    if (onTouch()) return
    // once now, and once more after a popup that closed has handed the cursor back
    const still = byMouse()
    const go = (again?: boolean) => {
      const row = [...linesBox.current?.querySelectorAll<HTMLElement>('tr[data-sku]') ?? []].find(r => r.dataset.sku === sku), a = document.activeElement
      if (!row || row.contains(a) || a?.closest('.ss-pop')) return
      if (again && isField(a) && !a.matches('[data-testid="line-add-item"]')) return // already typing in another box
      goTo(fieldsOf(row)[0], still)
    }
    let moved = false // a key pressed in between: the cursor is already going somewhere
    const key = () => { moved = true }
    window.addEventListener('keydown', key, { capture: true, once: true })
    setTimeout(go, 0); setTimeout(() => { window.removeEventListener('keydown', key, true); if (!moved) go(true) }, 70)
  }
  const startLine = () => { if (onTouch()) { focusAdd(); return } setInsertAt(null); setNewLine(true) }
  const add = (it: Item, uom?: string, scanned?: boolean) => {
    const u = uom ?? docUnit(it, side), f = factorOf(it, u)
    const ex = lines.find(l => l.sku === it.sku)
    if (ex) onChange(lines.map(l => (l.sku === it.sku ? more(l, it, u, 1) : l)))
    else onChange(placed(lines, [{ sku: it.sku, qty: f, uom: u, ...start(it, u) }]))
    setInsertAt(null)
    if (scanned) return
    setNewLine(false)
    fresh.current = { sku: it.sku, own: !ex }
    goLine(it.sku)
  }
  /** Find items (BR-22 to BR-25, BR-64): what the picker's basket holds, added in one go. One line per item, as before:
   *  an item already on the document gets the quantity added to its line. */
  const [finding, setFinding] = useState(false)
  /** 21 Dec: Find items opened from a category in Add item shows every item of it as a table */
  const [findCat, setFindCat] = useState<string | undefined>(undefined)
  const kept = useRef<Basket[]>([])
  const keep = useRef((b: Basket[]) => { kept.current = b }).current
  const addMany = (entries: PickEntry[]) => {
    let next = [...lines]
    const added: EditLine[] = []
    const skipped: string[] = []
    for (const e of entries) {
      const it = idx.items.get(e.sku)
      if (!it || (pick && !pick(it))) { skipped.push(e.sku); continue }
      const qty = e.qty * factorOf(it, e.uom)
      const ex = next.find(l => l.sku === it.sku)
      const nf = added.findIndex(l => l.sku === it.sku)
      if (ex) next = next.map(l => (l.sku === it.sku ? more(l, it, e.uom, e.qty) : l))
      else if (nf >= 0) added[nf] = more(added[nf]!, it, e.uom, e.qty)
      else added.push({ sku: it.sku, qty, uom: e.uom, ...start(it, e.uom) })
    }
    onChange(placed(next, added))
    setInsertAt(null); setNewLine(false)
    const first = entries.find(e => !skipped.includes(e.sku))?.sku
    fresh.current = null
    if (first) goLine(first)
    if (skipped.length) toast('err', `${tr('Not added')}: ${skipped.join(', ')}`)
    else toast('ok', `${new Set(entries.map(e => e.sku)).size} ${tr(new Set(entries.map(e => e.sku)).size === 1 ? 'item added' : 'items added')}`)
  }
  const onDoc = new Map(lines.map(l => [l.sku, l.qty]))
  const setLine = (i: number, patch: Partial<EditLine>) => onChange(lines.map((x, j) => (j === i ? { ...x, ...patch } : x)))
  /* BR-65: tick several lines and remove them in one go, after a confirmation; Undo puts them back while the draft is open.
   * Only lines on screen can be ticked (a line is one item); a line removed some other way drops out of the ticks. */
  const [tickedRaw, setTicked] = useState<ReadonlySet<string>>(() => new Set())
  // BR-98: a line that must stay cannot be ticked for removal
  const skus = lines.filter(l => !locks?.(l.sku)?.keep).map(l => l.sku)
  const ticked = new Set([...tickedRaw].filter(s => skus.includes(s)))
  const [asking, setAsking] = useState(false)
  const [undo, setUndo] = useState<{ removed: { at: number; line: EditLine }[] } | null>(null)
  // the tick boxes show once Select lines is pressed (with two lines or more), so the lines look as before until then
  const [selMode, setSelMode] = useState(false)
  const multi = skus.length > 1 && selMode
  const removeTicked = () => {
    const { kept, removed } = removeLines(lines, l => ticked.has(l.sku))
    setAsking(false); setTicked(new Set()); setUndo({ removed })
    onChange(kept)
    toast('ok', tfsel(removed.length === 1 ? '{n} line removed. Totals updated.' : '{n} lines removed. Totals updated.', { n: removed.length }))
  }
  // Stream J (BR-50, BR-69): the Add item list holds every item (50,000 in the large-data test). It is built again only when
  // the items, their stock in the chosen store or the language change (AddItemSelect below), not on every key typed in a line.
  const choices = pick ? idx.data.items.filter(pick) : idx.data.items
  // 21 Dec: the categories with items, so typing a category name in Add item offers every item in it as a table
  const catNodes = idx.data.catalogue?.nodes
  const cats = useMemo(() => JSON.stringify((catNodes ?? []).filter(n => n.active !== false && (n.liveItems || n.items) > 0).map(n => ({ id: n.id, label: n.path || n.name, n: n.liveItems || n.items }))), [catNodes])
  const avail = stockAt ? choices.map(i => (i.kind ? undefined : stockAt(i.sku))) : undefined
  // 17 Dec: Add item is where the next item goes in (Insert, Enter on the last line), as the scan box was
  // 26 Dec: the line grid keeps its heading in view while it fits its card; only a wider one scrolls sideways inside it
  useEffect(() => {
    const b = linesBox.current, tb = b?.querySelector(':scope > table'); if (!b || !tb) return
    const fit = () => { const cs = getComputedStyle(b); b.classList.toggle('lines-wide', tb.getBoundingClientRect().width > b.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) + 1) }
    const o = new ResizeObserver(fit); o.observe(b); o.observe(tb); fit()
    return () => o.disconnect()
  }, [])
  const focusAdd = () => linesBox.current?.querySelector<HTMLSelectElement>('[data-testid="line-add-item"]')?.focus()
  const pickAdd = (v: string, searched?: string, scanned?: boolean) => {
    const it = idx.items.get(v); if (!it) return
    // a pack's own barcode typed or scanned into the search adds that pack (a carton), as the scan box did
    const hit = searched ? findByCode(idx.data.items, searched) : undefined
    add(it, hit && hit.it.sku === it.sku && hit.uom !== it.uom ? hit.uom : undefined, scanned)
  }
  const onAddPick = useRef(pickAdd)
  const addKeys = (e: React.KeyboardEvent<HTMLSelectElement>) => {
    if (e.key === 'F2') { e.preventDefault(); setFinding(true) } else if (e.key === 'Escape' && at != null) { e.preventDefault(); e.stopPropagation(); setInsertAt(null) }
  }
  const onAddKey = useRef(addKeys)
  // 21 Dec: items ticked in the Add item list itself come in together, each in the document's unit, as Find items adds them
  const addTicked = (vals: string[]) => addMany(vals.flatMap(v => { const it = idx.items.get(v); return it ? [{ sku: v, uom: docUnit(it, side), qty: 1 }] : [] }))
  const onAddTicked = useRef(addTicked)
  /** The new line is left without an item: it goes, and the cursor with it to the line above or to what follows the lines. */
  const leaveNew = (back: boolean) => {
    const sel = linesBox.current?.querySelector<HTMLElement>('[data-testid="line-new-item"]'), table = sel?.closest('table')
    if (!sel || !table) return
    if (!(back ? goBack(sel) : leaveLines(table))) focusAdd()
    setNewLine(false)
  }
  const onLeave = useRef(leaveNew)
  // the new line opens its list at once, so the next thing typed finds the item
  useEffect(() => {
    if (!newLine) return
    const sel = linesBox.current?.querySelector<HTMLSelectElement>('[data-testid="line-new-item"]')
    if (sel) { sel.focus(); roomBelow(sel); sel.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })) }
    // clicked or tabbed away to another box of the same form: the empty line goes
    const away = (e: FocusEvent) => { const to = e.target as HTMLElement, s = linesBox.current?.querySelector('[data-testid="line-new-item"]'); if (s && !s.closest('tr')!.contains(to) && !to.closest('.ss-host') && to !== s.closest('[aria-modal="true"]') && to.closest('[aria-modal="true"]') === s.closest('[aria-modal="true"]')) setNewLine(false) }
    document.addEventListener('focusin', away)
    return () => document.removeEventListener('focusin', away)
  }, [newLine])
  useLayoutEffect(() => { onLeave.current = leaveNew; onAddPick.current = pickAdd; onAddKey.current = addKeys; onAddTicked.current = addTicked })
  useEffect(() => {
    const b = linesBox.current; if (!b) return
    const h = (e: Event) => { if ((e.target as Element | null)?.matches?.('[data-testid="line-add-item"], [data-testid="line-new-item"]')) onAddTicked.current((e as CustomEvent<string[]>).detail ?? []) }
    const c = (e: Event) => { if ((e.target as Element | null)?.matches?.('[data-testid="line-add-item"], [data-testid="line-new-item"]')) { setFindCat((e as CustomEvent<string>).detail); setFinding(true) } }
    const l = (e: Event) => { onLeave.current((e as CustomEvent<string>).detail === 'back') }
    b.addEventListener(LEAVE_EVENT, l)
    b.addEventListener(ADD_MANY_EVENT, h); b.addEventListener(CATEGORY_EVENT, c)
    return () => { b.removeEventListener(LEAVE_EVENT, l); b.removeEventListener(ADD_MANY_EVENT, h); b.removeEventListener(CATEGORY_EVENT, c) }
  }, [])
  return (
    <div className="lines" ref={linesBox}>
      <div className="scan-row">
        <AddItemSelect items={idx.data.items} nodes={idx.data.catalogue?.nodes} choices={choices} avail={avail} availKey={avail ? avail.join(',') : ''} lang={getLang()} onPick={onAddPick} onKeyDown={onAddKey} cats={server ? cats : ''} wh={wh}
          insight={server && (side === 'sell' || side === 'buy') ? `${side === 'sell' ? 'sales' : 'purchase'}:${party ?? ''}` : ''} />
        {skus.length > 1 && <Btn icon={<ListChecks size={16} />} aria-pressed={selMode} onClick={() => { if (selMode) setTicked(new Set()); setSelMode(m => !m) }} title={tr('Tick several lines to remove them together')} data-testid="lines-select">{selMode ? 'Done selecting' : 'Select lines'}</Btn>}
        <Btn className="ip-open" icon={<ListPlus size={16} />} onClick={() => setFinding(true)} title={tr('Search, filter and pick many items at once (F2 in Add item)')} data-testid="line-find-items">Find items</Btn>
      </div>
      {finding && <ItemPicker ctx={side} key={findCat ?? ''} startCat={findCat} insight={server && (side === 'sell' || side === 'buy') ? { mode: side === 'sell' ? 'sales' : 'purchase', party } : undefined} kept={kept.current} onKeep={keep} onClose={() => { setFinding(false); setFindCat(undefined) }} onAdd={addMany} onDoc={onDoc} stockAt={stockAt}
        allow={sku => { const it = idx.items.get(sku); if (!it) return tr('This item is not in your item list yet: reload the page.'); return pick && !pick(it) ? (pickRefused?.(it) ?? `${it.sku} ${tr('cannot be added here.')}`) : null }}
        rateOf={amountLabel ? (sku, u) => { const it = idx.items.get(sku); if (!it) return undefined; const a = priceIn(now, it, u); return a == null ? undefined : money(a * factorOf(it, u)) } : undefined} />}
      {multi && ticked.size > 0 && <div className="sel-bar sel-bar-lines" role="region" aria-label={tr('Selected lines')} data-testid="lines-sel-bar">
        <b data-testid="lines-sel-count">{tfsel(ticked.size === 1 ? '{n} line selected' : '{n} lines selected', { n: ticked.size })}</b>
        <span className="sel-bar-acts"><Btn size="sm" variant="danger" icon={<Trash2 size={14} />} onClick={() => setAsking(true)} data-testid="lines-remove-selected">Remove selected</Btn></span>
        <button type="button" className="link small" onClick={() => setTicked(new Set())} data-testid="lines-sel-clear">{tr('Clear selection')}</button>
      </div>}
      {undo && !ticked.size && <div className="sel-bar sel-undo" role="status" data-testid="lines-undo-bar">
        <span>{tfsel(undo.removed.length === 1 ? '{n} line removed from this draft.' : '{n} lines removed from this draft.', { n: undo.removed.length })}</span>
        <button type="button" className="link small" onClick={() => { onChange(restoreLines(lines, undo.removed, l => l.sku)); setUndo(null) }} data-testid="lines-undo">{tr('Undo')}</button>
        <button type="button" className="link small muted" onClick={() => setUndo(null)} aria-label={tr('Close')} data-testid="lines-undo-close">×</button>
      </div>}
      {asking && <Modal ask title={tfsel(ticked.size === 1 ? 'Remove {n} line?' : 'Remove {n} lines?', { n: ticked.size })} onClose={() => setAsking(false)}
        actions={<><Btn variant="primary" onClick={() => setAsking(false)} data-testid="lines-remove-keep" autoFocus>Keep them</Btn><Btn variant="danger" onClick={removeTicked} data-testid="lines-remove-yes">Remove</Btn></>}>
        <p>{tr('These lines come off this draft. The quantities, discounts and totals are worked out again. Nothing is saved until you save the document.')}</p>
        <ul className="small" data-testid="lines-remove-list">{lines.filter(l => ticked.has(l.sku)).map(l => <li key={l.sku}><b>{l.sku}</b> {idx.items.get(l.sku)?.name} · {fmtQty(l.qty)} {idx.items.get(l.sku)?.uom}<ItemFacts sku={l.sku} desc={l.desc} /></li>)}</ul>
      </Modal>}
      {at != null && <div className="sel-bar line-insert-bar" role="status" data-testid="line-insert-bar">
        <BetweenHorizontalStart size={16} aria-hidden /> <span>{tfsel('The next item goes above line {n} ({sku}). Scan, pick or use Find items.', { n: at + 1, sku: lines[at]!.sku })}</span>
        <button type="button" className="link small" onClick={() => setInsertAt(null)} data-testid="line-insert-cancel">{tr('Cancel')}</button>
      </div>}
      {/* BR-50 (stream J): Enter in a line's box goes to the same box on the next line (Shift+Enter: the line above); on the
          last line, and on a line just picked, it starts a new line (28 Dec). Tab moves along the line. */}
      <table className="dt line-table line-cards" onKeyDown={e => {
        // client notes 17 Dec (1.1): Insert on a line: the next item goes in above it
        if (isInsertKey(e)) {
          const n = Number((e.target as HTMLElement).closest('tr')?.getAttribute('data-line'))
          if (Number.isInteger(n) && n >= 0) { e.preventDefault(); setInsertAt(n); focusAdd() }
          return
        }
        const td = (e.target as HTMLElement).closest('td'), row = (e.target as HTMLElement).closest<HTMLElement>('tr[data-sku]')
        // Tab can stop at the end of a line on one of its buttons ("18 available"): the line's keys work there too, and Space presses it
        const button = !onTouch() && onLineButton(e.target)
        if (!td || !row || !(button || isField(e.target))) return
        if (button && spacePresses(e.nativeEvent)) return
        const sku = row.dataset.sku!, gone = lines.findIndex(l => l.sku === sku)
        /** takes the line off, and leaves Undo, as Remove selected does */
        const takeOff = () => { setUndo({ removed: [{ at: gone, line: lines[gone]! }] }); onChange(lines.filter(l => l.sku !== sku)) }
        const mine = fresh.current?.sku === sku ? fresh.current : null
        // the cursor went on into the line: Backspace no longer takes the line off, it goes back box by box and on to the line above
        if (mine && (fieldsOf(row)[0] !== e.target || e.key === 'Tab')) mine.own = false
        if (!onTouch() && isRemoveKey(e)) {
          e.preventDefault()
          if (gone < 0 || locks?.(sku)?.keep || locks?.(sku)?.all) return
          const near = lines[gone + 1] ?? lines[gone - 1]
          takeOff()
          if (near) goLine(near.sku); else setTimeout(focusAdd, 0)
          return
        }
        // the description typed on a line just picked: the first Backspace only clears it, as the next one takes the line off
        if (!onTouch() && mine?.own && fieldsOf(row)[0] === e.target && clearsAndLeaves(e.nativeEvent)) { e.preventDefault(); emptyBox(e.target as HTMLTextAreaElement); return }
        // Backspace on a line just picked, with nothing more to clear in its first box: the wrong item goes, to pick another
        if (!onTouch() && mine?.own && gone === lines.length - 1 && fieldsOf(row)[0] === e.target && !locks?.(sku)?.keep && backspaceLeaves(e.nativeEvent)) { e.preventDefault(); fresh.current = null; takeOff(); startLine(); return }
        // on a phone, as before: Enter works from the number boxes only
        if (e.key !== 'Enter' || e.altKey || e.ctrlKey || e.metaKey || (onTouch() && !(e.target instanceof HTMLInputElement))) return
        if (e.shiftKey && e.target instanceof HTMLTextAreaElement) return // a second line in the description
        e.preventDefault()
        if (e.repeat) return
        const col = Array.from(row.children).indexOf(td)
        const next = mine && !e.shiftKey ? null : e.shiftKey ? row.previousElementSibling : row.nextElementSibling
        const to = fieldsOf(next?.children[col])[0] ?? (next?.hasAttribute('data-sku') ? fieldsOf(next)[0] : undefined)
        if (mine && !e.shiftKey) fresh.current = null
        if (to) goTo(to); else if (!e.shiftKey) startLine()
      }}>
        <thead><tr>{multi && <th className="sel-cell"><SelCheck state={pageState(ticked, skus)} onChange={() => { setUndo(null); setTicked(setMany(ticked, skus, pageState(ticked, skus) !== 'all')) }} label={tr('Select every line')} testid="lines-sel-all" /></th>}<th>{tr('Item')}</th><ItemHeads /><th className="num lc-qty-h">{tr('Quantity')}</th>{amountLabel && <th className={rateTools ? 'num lh-amt-tools' : 'num'}>{tr(amountLabel)} ({cur})</th>}{amountLabel && <th className="num">{tr('With tax')} ({cur})</th>}{withDisc && <th className="num">{tr('Disc %')}</th>}{(withDisc || withNet) && <th className="num">{tr('Net')} ({cur})</th>}{taxCol && <th data-testid="line-tax-head">{tr('Tax code')}</th>}{withVat && <th className="num" data-testid="line-vat-head">{tr('Amount incl. VAT')} ({cur})</th>}{info && <th>{tr(withDisc ? 'Stock, last rate and checks' : 'Availability')}</th>}<th aria-label={tr('Remove')} /></tr></thead>
        <tbody>
          {lines.length === 0 && !newLine && <tr><td colSpan={5 + (amountLabel ? 2 : 0) + (withDisc ? 2 : withNet ? 1 : 0) + (info ? 1 : 0) + (multi ? 1 : 0) + (taxCol ? 1 : 0) + (withVat ? 1 : 0)} className="empty-cell">{tr('No lines yet. Scan a barcode or pick an item above.')}</td></tr>}
          {lines.map((l, i) => {
            const it = idx.items.get(l.sku)
            const f = fOf(l)
            const whole = !it || unitDef(idx.data, it.uom)?.whole !== false
            const hint = l.mix ? (l.qty ? `= ${l.qty} ${it?.uom}` : '') : f > 1 ? `= ${l.qty} ${it?.uom}` : compoundHint(it, l.qty) ? `= ${compoundHint(it, l.qty)}` : ''
            const lk = locks?.(l.sku)
            return (
              <tr key={l.sku} data-line={i} data-sku={l.sku} className={[ticked.has(l.sku) && 'row-sel', at === i && 'row-insert-above'].filter(Boolean).join(' ') || undefined}>
                {multi && <td className="sel-cell">{!lk?.keep && <SelCheck state={ticked.has(l.sku)} onChange={() => { setUndo(null); setTicked(toggle(ticked, l.sku)) }} label={`${tr('Select')} ${l.sku}`} testid={`line-sel-${l.sku}`} />}</td>}
                <td className="lc-item" title={it ? `${l.sku} · ${it.name}${l.desc || it.description ? `\n${toPlain(l.desc || it.description || '')}` : ''}` : l.sku}><ItemLink sku={l.sku} bold /> <span className="muted">{it?.name}</span>{lk?.note && <div className="small muted line-lock-note" data-testid={`line-lock-${l.sku}`}><Lock size={11} aria-hidden /> {lk.note}</div>}
                  {side === 'sell' && (withDisc || priceOf) && l.qty * (l.amount ?? 0) > 0 && namedLikeDiscount(it) && <div className="small warn-text line-disc-note" role="note" data-testid={`line-adds-${l.sku}`}><AlertTriangle size={11} aria-hidden /> {tfsel('This line adds {amount} to the total. It does not take it off.', { amount: money(l.qty * (l.amount ?? 0) * (1 - (l.disc ?? 0) / 100)) })} {tr(withDisc ? 'To give a discount, remove this line and use Disc %, or the discount on the whole document.' : 'To give a discount, remove this line and set the discount on the quotation, order or invoice.')}</div>}</td>
                <ItemCols sku={l.sku} desc={l.desc} edit={<DescInput sku={l.sku} desc={l.desc} disabled={!!lk?.all} onChange={desc => setLine(i, { desc })} />} />
                <td className="num lc-qty" data-label={tr('Quantity')}><span className="qty-in">
                  {l.mix && it
                    ? <span className="qty-mix-wrap"><input dir="ltr" className="qty-mix" disabled={!!lk?.all} value={draft[l.sku] ?? (l.qty ? compound(it, l.qty) : '')} placeholder={`e.g. 2 ${it.uoms?.[it.uoms.length - 1]?.uom ?? ''} 5 ${it.uom}`} aria-label={`Quantity for ${l.sku} in mixed units`} data-testid={`qty-mix-${l.sku}`}
                      title={qtyTip(it, l.qty, { mix: true })} style={growChars(draft[l.sku] ?? (l.qty ? compound(it, l.qty) : ''), `e.g. 2 ${it.uoms?.[it.uoms.length - 1]?.uom ?? ''} 5 ${it.uom}`)} onFocus={growOnFocus}
                      onChange={e => { const v = e.target.value; setDraft({ ...draft, [l.sku]: v }); try { setLine(i, repriced(l, mixQty(l, it, parseQty(it, v), lk?.price ? undefined : packPrice(now, it)))) } catch { /* still typing */ } }}
                      onBlur={() => setDraft(({ [l.sku]: _, ...rest }) => rest)} /></span>
                    : <>
                      {/* round 13 (15 Dec, phone): − and + beside the quantity, one unit at a time, so a salesman needs no keyboard. Shown on a phone only. */}
                      <button type="button" className="qty-step" onClick={() => setLine(i, { qty: Math.max(1, Math.round(l.qty / f * 10000) / 10000 - 1) * f })} disabled={!!lk?.all || l.qty / f <= 1 || (!!lk?.minQty && l.qty - f < lk.minQty - 0.0001)} aria-label={`${tr('One less')} ${l.sku}`} data-testid={`qty-dec-${l.sku}`}><Minus size={16} /></button>
                      <input type="number" min={lk?.minQty ? Math.round(lk.minQty / f * 10000) / 10000 : 0} disabled={!!lk?.all} step={whole || f > 1 ? 1 : 'any'} inputMode={whole || f > 1 ? 'numeric' : 'decimal'} value={l.qty ? Math.round(l.qty / f * 10000) / 10000 : ''} aria-label={`Quantity for ${l.sku}`} data-testid={`qty-${l.sku}`} title={qtyTip(it, l.qty, { uom: l.uom }) || undefined}
                      onChange={e => { const n = Math.max(0, Number(e.target.value)); setLine(i, { qty: (whole || f > 1 ? Math.floor(n) : Math.round(n * 1000) / 1000) * f }) }} />
                      <button type="button" className="qty-step" disabled={!!lk?.all} onClick={() => setLine(i, { qty: (Math.round(l.qty / f * 10000) / 10000 + 1) * f })} aria-label={`${tr('One more')} ${l.sku}`} data-testid={`qty-inc-${l.sku}`}><Plus size={16} /></button>
                    </>}
                  {it?.uoms?.length ? <WrapSelect className="uom-sel" disabled={!!(lk?.all || lk?.unit)} title={hint || undefined} value={l.mix ? MIX : l.uom ?? it.uom} aria-label={`Unit for ${l.sku}`} data-testid={`uom-${l.sku}`} onChange={e => {
                    const v = e.target.value
                    if (v === MIX) { setLine(i, { mix: true, uom: it.uom }); return }
                    const nf = factorOf(it, v)
                    // a sales line, and a purchase line still at the price filled in, takes the price for the unit chosen
                    const wasDisc = discOf(now, it, l.uom), again = defaultAmount && (side === 'sell' || (side === 'buy' && ours(l))) ? start(it, v) : { amount: l.amount }
                    setLine(i, { mix: false, uom: v, qty: Math.max(1, Math.round(l.qty / f)) * nf, amount: again.amount, ...(side === 'sell' && withDisc && (wasDisc ?? 0) === (l.disc ?? 0) ? { disc: discOf(now, it, v) } : {}) })
                  }}>
                    {unitsOf(it).map(u => <option key={u.uom} value={u.uom}>{u.factor === 1 ? u.uom : nestedLabel(it, u)}</option>)}
                    <option value={MIX}>{tr('Mixed units…')}</option></WrapSelect> : <span className="muted">{it?.uom}</span>}
                  {hint && <small className="muted uom-eq" data-testid={`uom-eq-${l.sku}`}>{hint}</small>}
                  {/* 16 Dec: on a touch screen there is no hover, so the same help shows under the box while it is tapped */}
                  {it?.uoms?.length ? <small className="qty-tip" role="note" data-testid={`qty-tip-${l.sku}`}>{qtyTip(it, l.qty, l.mix ? { mix: true } : { uom: l.uom })}</small> : null}</span>
                  {lots && <BatchBoxes sku={l.sku} qty={l.qty} lot={l.lot} onChange={lot => setLine(i, { lot })} testid="line" />}
                  {picks && <BatchPick sku={l.sku} qty={l.qty} wh={wh} pick={l.batches} onPick={batches => setLine(i, { batches })} testid="line" />}</td>
                {amountLabel && <td className="num lc-amt" data-label={`${tr(amountLabel)} (${cur})`}><input type="number" min={0} step={0.01} inputMode="decimal" className={jumpOf(l) ? 'amt amt-jump' : 'amt'} disabled={!!(lk?.all || lk?.price)} value={l.amount != null ? Math.round(l.amount * f / fr * 100) / 100 : ''} aria-label={`${amountLabel} for ${l.sku}`} data-testid={`amt-${l.sku}`}
                  onChange={e => setLine(i, { amount: Number(e.target.value) * fr / f })} />{rateTools?.(l.sku)}{priceOf && <CustomerPriceTag customerId={priceOf.customerId} date={priceOf.date} sku={l.sku} uom={l.mix ? undefined : l.uom} amount={l.amount} money={money} />}{it && defaultAmount && same(l.amount, lastOf(now, it, unitOf(l))) && l.amount != null && <LastPriceTag last={lastRow(now, it, unitOf(l))!} sku={l.sku} />}{(f > 1 || l.mix) && <small className="muted uom-eq">{tr('per')} {l.mix ? it?.uom : l.uom}</small>}</td>}
                {amountLabel && <td className="num lc-incl" data-label={`${tr('With tax')} (${cur})`}><WithTax bare sku={l.sku} excl={l.amount != null ? l.amount * f / fr : undefined} rate={rateFor(l)} disabled={!!(lk?.all || lk?.price)} onExcl={x => setLine(i, { amount: x * fr / f })} /></td>}
                {withDisc && <td className="num lc-disc" data-label={tr('Disc %')}><input type="number" min={0} max={99} step={0.5} inputMode="decimal" className="amt disc" disabled={!!(lk?.all || lk?.price)} value={l.disc ?? ''} placeholder="0" aria-label={`Discount % for ${l.sku}`} data-testid={`disc-${l.sku}`}
                  onChange={e => setLine(i, { disc: e.target.value === '' ? undefined : Math.max(0, Math.min(99, Number(e.target.value))) })} /></td>}
                {(withDisc || withNet) && <td className="num lc-net" data-label={`${tr('Net')} (${cur})`} data-testid={`net-${l.sku}`}>{money(l.qty * (l.amount ?? 0) * (1 - (l.disc ?? 0) / 100))}</td>}
                {taxCol && <td data-label={tr('Tax code')} className="lc-tax"><TaxCodeSelect all={taxCol.all} choices={taxCol.choices} locked={taxCol.locked} held={lk?.all || lk?.price ? lk.note : undefined} value={taxCol.locked ? taxCol.defaultFor(it, l.sku) : l.tax ?? taxCol.defaultFor(it, l.sku)}
                  onChange={v => setLine(i, { tax: v === taxCol.defaultFor(it, l.sku) ? undefined : v })} label={`${tr('Tax code')} ${l.sku}`} testid={`tax-${l.sku}`} /></td>}
                {withVat && <td className="num lc-net" data-label={`${tr('Amount incl. VAT')} (${cur})`} data-testid={`incl-${l.sku}`}>{money(lineInclVat(l.qty * (l.amount ?? 0) * (1 - (l.disc ?? 0) / 100), rateOf(taxCol?.all ?? null, l.tax ?? taxCol?.defaultFor(it, l.sku))))}</td>}
                {info && <td className="small lc-info">{info(l.sku, l.qty)}</td>}
                <td className="lc-remove"><button type="button" className="icon-btn line-insert-btn" aria-pressed={at === i} title={tr('Insert line above (Insert key)')} aria-label={`${tr('Insert line above')} ${l.sku}`} onClick={() => { setInsertAt(at === i ? null : i); focusAdd() }} data-testid={`line-insert-${l.sku}`}><BetweenHorizontalStart size={16} /></button>{lk?.keep ? <span className="icon-btn muted" title={lk.note} role="img" aria-label={`${l.sku}: ${tr('this line stays')}`} data-testid={`line-kept-${l.sku}`}><Lock size={14} aria-hidden /></span> : <button className="icon-btn" aria-label={`Remove ${l.sku}`} onClick={() => onChange(lines.filter((_, j) => j !== i))}><Trash2 size={16} /></button>}</td>
              </tr>
            )
          })}
          {newLine && <tr className="line-new" data-testid="line-new"><td colSpan={5 + (amountLabel ? 2 : 0) + (withDisc ? 2 : withNet ? 1 : 0) + (info ? 1 : 0) + (multi ? 1 : 0) + (taxCol ? 1 : 0) + (withVat ? 1 : 0)}>
            <AddItemSelect newLine items={idx.data.items} nodes={idx.data.catalogue?.nodes} choices={choices} avail={avail} availKey={avail ? avail.join(',') : ''} lang={getLang()} onPick={onAddPick} onKeyDown={onAddKey} cats={server ? cats : ''} wh={wh}
              insight={server && (side === 'sell' || side === 'buy') ? `${side === 'sell' ? 'sales' : 'purchase'}:${party ?? ''}` : ''} /></td></tr>}
        </tbody>
      </table>
      {/* 28 Dec (client): Tab past the last box of the last line stops here, so Enter still starts a new line below */}
      {lines.length > 0 && !newLine && <button type="button" className="link line-end" data-line-end="" onClick={startLine} data-testid="line-end"
        onKeyDown={e => { if (isRemoveKey(e)) { e.preventDefault(); const last = lines[lines.length - 1]!; linesBox.current?.querySelector<HTMLElement>(`tr[data-sku="${CSS.escape(last.sku)}"] textarea, tr[data-sku="${CSS.escape(last.sku)}"] input`)?.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', ctrlKey: true, bubbles: true, cancelable: true })) } }}>
        <Plus size={14} aria-hidden /> {tr('New line')} <kbd>Enter</kbd></button>}
      {lines.map(l => { const j = jumpOf(l), k = fOf(l); return j && <p key={l.sku} className="small warn-text line-jump" role="note" data-testid={`line-jump-${l.sku}`}><AlertTriangle size={13} aria-hidden /> {tfsel(jumpText(j.up, j.from), { sku: l.sku, price: money((l.amount ?? 0) * k), n: j.times.toLocaleString('en-US'), last: money(j.then * k) })} {tr('Check the price and the unit before you save.')}</p> })}
      {lots && server && <LotGapNote gap={lotGap(idx.data, idx.items, lines)} testid="line-lot-gap" />}
    </div>
  )
}

/** sourceIds: also the documents made from this one (its invoices, receipts, bills), whose postings are the chain's (UAT 11 Dec);
 *  empty: what to say when nothing has posted yet. */
export function Postings({ sourceId, sourceIds, empty, lineDetails }: { sourceId: string; sourceIds?: string[]; empty?: string
  /** client notes 17 Dec: under each account, the line's customer or supplier and its own narration (manual journals) */
  lineDetails?: boolean }) {
  const { idx } = useApp()
  // oldest first in posting order, so a payment never shows above the bill it pays (round 3)
  const entries = postingsOf(journalFor(idx), [sourceId, ...(sourceIds ?? [])])
  const acc = new Map(idx.data.accounts.map(a => [a.code, a.name]))
  if (!entries.length) return <p className="muted small">{tr(empty ?? 'No finance postings yet. They appear when stock is posted.')}</p>
  return (
    <div className="postings">
      {entries.map(e => (
        <div key={e.id} className="posting">
          <div className="posting-head"><b>{e.ref}</b> · {fmtDate(e.date)} · {tMemo(e.memo)}</div>
          <table className="dt compact-table dt-stack">
            <thead><tr><th>{tr('Account')}</th><th className="num">{tr('Debit')}</th><th className="num">{tr('Credit')}</th></tr></thead>
            <tbody>{e.lines.map((l, i) => <tr key={i}><td>{l.account} {tAccount(acc.get(l.account))}{lineDetails && (l.party || l.note) ? <div className="small muted" data-testid={`jv-line-detail-${i}`}>{[l.party ? (idx.customers.get(l.party)?.name ?? idx.suppliers.get(l.party)?.name ?? l.party) : '', l.note ?? ''].filter(Boolean).join(' · ')}</div> : null}</td><td className="num">{l.debit ? fmtAED(l.debit) : ''}</td><td className="num">{l.credit ? fmtAED(l.credit) : ''}</td></tr>)}</tbody>
          </table>
        </div>
      ))}
      {!SERVER && <p className="demo-note">{tr('Illustrative posting for the demo. Ledger mapping and 5% VAT treatment are not a statutory accounting configuration.')}</p>}
    </div>
  )
}

export function AddLineHint() { return <span className="muted small"><Plus size={12} /> {tr('Tip: a scanner gun works in the scan box.')}</span> }
/** UAT 28 Dec (Save was live on an empty quotation): what a form still needs before it can be saved, said beside a Save that waits.
 *  `needs` are the gaps, as the sales order form words them ("a customer", "an item line"); none, and nothing shows. */
export const needsText = (needs: (string | false | undefined)[]) => { const w = needs.filter((x): x is string => !!x).map(x => tr(x)); return w.length < 2 ? w[0] ?? '' : tfsel('{a} and {b}', { a: w.slice(0, -1).join(tr(', ')), b: w[w.length - 1]! }) }
export function SaveNeeds({ needs, testid = 'save-missing' }: { needs: (string | false | undefined)[]; testid?: string }) {
  const what = needsText(needs)
  return what ? <span className="small muted save-missing save-needs foot-reason" role="status" data-testid={testid}>{tfsel('Add {what} to save.', { what })}</span> : null
}
/** A form's footer. Round 9: while a save runs (or `saving`, a step of the form's own before its save), every step in it waits
 *  and the pressed one shows Saving… (components/ui.tsx, Btn). */
export function Actions({ children, saving = false }: { children: React.ReactNode; saving?: boolean }) { return <FootSaving.Provider value={{ saving }}><div className="drawer-actions">{children}</div></FootSaving.Provider> }
/** A panel footer with at most `max` steps in view (UAT 11 Dec: the sales order footer ran to two rows). `first` are the valid next
 *  steps (deliver, invoice): they always stay in view. `rest` fills the remaining places in the order given; what does not fit goes
 *  under More, which opens a short list above the footer. Every step still shows only while it is valid (the caller leaves the
 *  others out), and the steps under More stay on the page, hidden until More is opened. */
const PHONE = '(max-width: 760px)'
const phoneNow = () => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(PHONE).matches
const onPhoneChange = (cb: () => void) => {
  if (typeof window === 'undefined' || !window.matchMedia) return () => {}
  const mq = window.matchMedia(PHONE); mq.addEventListener?.('change', cb)
  return () => mq.removeEventListener?.('change', cb)
}
export function FootActions({ first, rest, max = 3 }: { first: ReactElement[]; rest: ReactElement[]; max?: number }) {
  // UAT retest (7): on a phone the footer no longer runs off the screen sideways. The valid next steps stay in view with at
  // most one more step; the rest go under this More, and the footer wraps (styles.css), so every step can be reached
  const phone = useSyncExternalStore(onPhoneChange, phoneNow, () => false)
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    // Esc closes the list, not the panel under it
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); setOpen(false) } }
    document.addEventListener('mousedown', down); window.addEventListener('keydown', key, true)
    return () => { document.removeEventListener('mousedown', down); window.removeEventListener('keydown', key, true) }
  }, [open])
  const room = footRoom(phone, max, first.length, rest.length)
  const shownRest = rest.slice(0, room), more = rest.slice(room)
  return <div className="drawer-actions foot-capped">{first}{shownRest}
    {more.length > 0 && <div className="foot-more" ref={ref}>
      <Btn icon={<MoreHorizontal size={16} />} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(o => !o)} data-testid="foot-more">More</Btn>
      <div className="foot-more-list" role="menu" hidden={!open} data-testid="foot-more-list" onClick={() => setOpen(false)}>{more}</div>
    </div>}
  </div>
}
export { Btn }

/** UAT 11 Dec: a customer payment above what is due asks first. Shows how much is over and where it goes (the
 *  customer's advance, set off against their next invoice); the payment is recorded only once this is ticked. */
export function OverpayBox({ excess, due, checked, onChange, testid }: { excess: number; due: number; checked: boolean; onChange: (v: boolean) => void; testid: string }) {
  return <div className="approval-box pending" data-testid={`${testid}-excess`}>
    <div className="ab-head"><b>{fmtAED(excess)} {tr("more than due will go to the customer's advance")}</b></div>
    <p className="small">{tr('Due now')}: {fmtAED(due)}. {tr("The rest stays on the customer's account and is set off against their next invoice, or refunded to them.")}</p>
    <label className="check-row"><input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} data-testid={`${testid}-as-advance`} /> {tr("Yes, keep the extra as the customer's advance")}</label>
    <p className="small muted">{tr('Or lower the amount to')} {fmtAED(due)}.</p>
  </div>
}

/** What a receipt or payment is for: the open invoices or bills, or the party's account, to be set against invoices or bills later. */
export function AgainstPick({ side, onAccount, onChange, noneOpen, testid }: { side: 'customer' | 'supplier'; onAccount: boolean; onChange: (v: boolean) => void; /** nothing is open: on account is the only choice */ noneOpen: boolean; testid: string }) {
  const opt = (v: boolean, label: string) => <button type="button" role="radio" aria-checked={onAccount === v} className={onAccount === v ? 'on' : ''} disabled={!v && noneOpen} onClick={() => onChange(v)} data-testid={`${testid}-${v ? 'on-account' : 'against'}`}>{tr(label)}</button>
  return <div className="against-pick"><div className="seg" role="radiogroup" aria-label={tr(side === 'customer' ? 'What the receipt is for' : 'What the payment is for')}>
    {opt(false, side === 'customer' ? 'Against invoices' : 'Against bills')}{opt(true, 'On account')}</div></div>
}

/** An item on a transfer line: its code (it opens the item) and its name beside it, on one line like every other form
 *  (review 11 Dec: transfer lines showed only codes; client 26 Dec: lines get wider, not taller). */
export function ItemCell({ sku, name }: { sku: string; name?: string }) {
  const { idx } = useApp()
  const n = name ?? idx.items.get(sku)?.name
  return <span data-testid={`item-cell-${sku}`}>
    <ItemLink sku={sku} />{n && <> <span className="muted">{n}</span></>}
  </span>
}
