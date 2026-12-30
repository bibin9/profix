import { basketMore } from '../lib/units'
import { ItemFacts } from './ItemFacts'
import { cx } from '../lib/util'
import { SlideSide, useSlide } from './Slide'
import { WrapSelect } from './MasterSelect'
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Search, X, ClipboardPaste, ShoppingBasket, ChevronLeft, ChevronRight, Trash2, Check, Plus, Minus } from 'lucide-react'
import { useApp } from '../lib/store'
import { t } from '../lib/i18n'
import { fmtAED, fmtDate, fmtQty } from '../lib/util'
import { fmtFx } from '../lib/currency'
import { matchRows, parsePaste, searchItems, supplierPrices, unrelated, type Facet, type SupplierPrice, type MatchRow, type PickCtx, type PickItem, type PickResult } from '../lib/itemSearch'
import { RecordInfo, RecordSummary } from './RecordPreview'
import { ItemInsight, type InsightMode } from './ItemInsight'
import { toPlain } from '../lib/richText'
import { ItemBatches } from './ItemBatches'
import { mouseOver } from '../lib/mouseOver'
import { keyIsForControl } from '../lib/rowKeys'
import './ItemPicker.css'
import { PopupBack } from './ui'

/* The universal item picker (BRD v1.2, BR-22 to BR-25 and BR-64): one side panel over any document, so the user never
   leaves the document and nothing typed on it is lost.
   - Search any words in any order: name, alias, SKU / Part Number, barcode, brand, category, attributes. Exact codes first.
   - Filters (brand, category, colour, size, …) come from what matched; any order, any of them, or none.
   - A basket that stays through new searches, filters and pages: tick items, set each one's quantity and unit, review,
     remove or clear, then Add selected puts them all on the document at once.
   - A scanner works in the search box: an exact code or barcode goes straight into the basket.
   - Rows pasted from Excel are checked first: what matched goes into the basket, what did not is listed with the reason.
   - Stock (the document's store when known), unit and rate show beside each item. Sales warn when stock is short;
     purchases may order an item that is out of stock. */

export interface PickEntry { sku: string; uom: string; qty: number }
export interface Basket { sku: string; name: string; uom: string; qty: number; stockUom: string; units: { uom: string; factor: number }[]; available: number | null; kind: string
  /** the same item scanned or pasted in other packs too: a carton, then a box. Added to its line in their own units */
  also?: PickEntry[] }

const PAGE = 25

export function ItemPicker({ ctx, onClose, onAdd, allow, rateOf, stockAt, onDoc, wh, kept, onKeep, insight, startCat }: {
  /** 21 Dec: opened from a category in the Add item list: every item in it, shown as a table (price, cost, attributes, stock per store) */
  startCat?: string
  /** The smart preview of the item in the side pane: sales or purchase, for the document's customer or supplier (21 Dec). */
  insight?: { mode: InsightMode; party?: string }
  ctx: PickCtx
  onClose: () => void
  /** the basket, in the units chosen; the picker closes after */
  onAdd: (entries: PickEntry[]) => void
  /** the document's own rule on which items it takes: a reason when it does not take this one */
  allow?: (sku: string) => string | null
  /** the rate the document would put on a line of this item in this unit, formatted, or undefined when not shown */
  rateOf?: (sku: string, uom: string) => string | undefined
  /** stock the document's store has, when the document knows its store */
  stockAt?: (sku: string) => number | undefined
  /** stock units of each item already on the document */
  onDoc: Map<string, number>
  wh?: string | null
  /** the basket as it was when the picker was last closed without adding, and where to keep it on close */
  kept?: Basket[]; onKeep?: (b: Basket[]) => void
}) {
  const filtersSide = useSlide('profix.picker.filters'), detailSide = useSlide('profix.picker.detail')
  const { server, idx, toast, can } = useApp()
  // who each item was bought from and at what price: purchase prices are cost, so purchasing and finance only
  const seesBuying = can('procurement', 'view') || can('finance', 'view')
  const [sup, setSup] = useState<Record<string, SupplierPrice[]>>({})
  const [supOpen, setSupOpen] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [brands, setBrands] = useState<string[]>([])
  const [cat, setCat] = useState<string | null>(startCat ?? null)
  /* 21 Dec (client): a category's items as one table to compare: attributes, price, cost (roles that may see cost), stock in
     each store; tick many and add. The list stays the default; the table is offered whenever a category is chosen. */
  const [view, setView] = useState<'list' | 'table'>(startCat ? 'table' : 'list')
  const [attrs, setAttrs] = useState<Record<string, string[]>>({})
  const [offset, setOffset] = useState(0)
  const [res, setRes] = useState<PickResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState('')
  const [basket, setBasket] = useState<Basket[]>(kept ?? [])
  // closed without adding: the basket waits for the next time on this document
  const basketNow = useRef(basket)
  useEffect(() => { basketNow.current = basket }, [basket])
  useEffect(() => () => onKeep?.(basketNow.current), [onKeep])
  const [review, setReview] = useState(false)
  const [active, setActive] = useState(-1)
  const [mode, setMode] = useState<'search' | 'paste'>('search')
  /* client, 21 Dec: "they want to see everything like view screen or mouse over" while finding an item. On a wide screen a
     pane beside the results shows the whole record of the item under the mouse, or the one the arrow keys are on; on a
     narrower one the (i) beside each name shows its card. */
  const [peek, setPeek] = useState<string | null>(null)
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(min-width: 1200px)').matches)
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const m = window.matchMedia('(min-width: 1200px)'), on = () => setWide(m.matches)
    m.addEventListener('change', on); return () => m.removeEventListener('change', on)
  }, [])
  // on a phone the filters start folded, so the results get the screen
  const [phone] = useState(() => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(max-width: 760px)').matches)
  const [ms, setMs] = useState<number | null>(null)
  /** the search text the results on screen answer (for tests and screen readers) */
  const [answered, setAnswered] = useState<string | null>(null)
  /** and the page they are */
  const [shownAt, setShownAt] = useState(0)
  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const lastQ = useRef('')
  /** the search text the results on screen answer */
  const resFor = useRef<string | null>(null)
  const seq = useRef(0)
  /** a scan (Enter on an exact code) waits for the answer to the code just typed */
  const scanWanted = useRef<string | null>(null)

  const local = useMemo(() => ({ items: [...idx.data.items, ...(idx.data.inactiveItems ?? [])], nodes: idx.data.catalogue?.nodes ?? [], stockOf: stockAt }), [idx.data, stockAt])

  // a new search about something else clears the old search's filters; the basket stays
  const typeQ = (v: string) => {
    if (unrelated(lastQ.current, v) && (brands.length || cat || Object.keys(attrs).length)) { setBrands([]); setCat(null); setAttrs({}) }
    if (v.trim()) lastQ.current = v
    setQ(v); setOffset(0); setActive(-1)
  }

  const defUnit = (it: PickItem) => (ctx === 'buy' ? it.buyUom : ctx === 'sell' ? it.sellUom : null) ?? it.uom
  const unitsOf = (it: PickItem) => [{ uom: it.uom, factor: 1 }, ...it.units.filter(u => u.uom !== it.uom).sort((a, b) => a.factor - b.factor)]
  const avail = (it: { sku: string; available: number | null; kind: string }) => (it.kind !== 'stock' ? null : stockAt?.(it.sku) ?? it.available)
  const inBasket = (sku: string) => basket.find(b => b.sku === sku)
  const refused = (sku: string) => allow?.(sku) ?? null

  const toggle = (it: PickItem, uom?: string) => {
    if (inBasket(it.sku)) { setBasket(bs => bs.filter(b => b.sku !== it.sku)); return }
    const why = refused(it.sku)
    if (why) { toast('err', why); return }
    setBasket(bs => [...bs, { sku: it.sku, name: it.name, uom: uom ?? defUnit(it), qty: 1, stockUom: it.uom, units: unitsOf(it), available: avail(it), kind: it.kind }])
  }
  /** a scanned or typed exact code: into the basket (one more if it is there), then ready for the next scan */
  const scanIn = (it: PickItem) => {
    const why = refused(it.sku)
    if (why) { toast('err', why); return }
    const u = it.scannedUom ?? defUnit(it)
    setBasket(bs => bs.some(b => b.sku === it.sku)
      ? bs.map(b => (b.sku === it.sku ? basketMore(b, u, 1) : b))
      : [...bs, { sku: it.sku, name: it.name, uom: u, qty: 1, stockUom: it.uom, units: unitsOf(it), available: avail(it), kind: it.kind }])
    toast('ok', `${it.sku} ${t('in the basket')}`)
    setQ(''); lastQ.current = ''; searchRef.current?.focus()
  }
  const setB = (sku: string, patch: Partial<Basket>) => setBasket(bs => bs.map(b => (b.sku === sku ? { ...b, ...patch } : b)))
  const factor = (b: Basket, uom = b.uom) => b.units.find(u => u.uom === uom)?.factor ?? 1
  const short = (b: Basket) => ctx === 'sell' && b.available != null && b.qty * factor(b) + (b.also ?? []).reduce((s, a) => s + a.qty * factor(b, a.uom), 0) + (onDoc.get(b.sku) ?? 0) > b.available

  const run = useCallback(async () => {
    const n = ++seq.current
    setLoading(true); setErr('')
    const t0 = performance.now()
    try {
      const r = await searchItems(server, local, { q, ctx, brands, cat, attrs, wh: wh ?? null, limit: PAGE, offset })
      if (n !== seq.current) return
      setRes(r); resFor.current = q; setAnswered(q); setShownAt(offset); setMs(Math.round(performance.now() - t0))
      if (scanWanted.current !== null && scanWanted.current === q) {
        scanWanted.current = null
        const hit = r.items.find(i => i.exact)
        if (hit) { scanIn(hit); return }
        toast('err', `${t('No item has the code')} “${q.trim()}”`)
      }
    } catch (e) {
      if (n === seq.current) setErr(e instanceof Error ? e.message : String(e))
    } finally { if (n === seq.current) setLoading(false) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server, local, q, ctx, brands, cat, attrs, wh, offset])
  useEffect(() => { const h = setTimeout(run, q ? 180 : 0); return () => clearTimeout(h) }, [run, q])
  useEffect(() => { searchRef.current?.focus() }, [])
  // one request for the page on screen, only for items not asked about yet
  useEffect(() => {
    if (!seesBuying || !res) return
    const want = res.items.map(i => i.sku).filter(k => !(k in sup))
    if (!want.length) return
    let live = true
    supplierPrices(server, idx.data, want).then(r => { if (live) setSup(m => ({ ...m, ...Object.fromEntries(want.map(k => [k, r[k] ?? []])) })) }).catch(() => { /* the picker works without them */ })
    return () => { live = false }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [res, seesBuying, server])

  const addAll = () => {
    const ok = basket.flatMap(b => [{ sku: b.sku, uom: b.uom, qty: b.qty }, ...(b.also ?? [])]).filter(b => b.qty > 0)
    if (!ok.length) { toast('err', t('Tick at least one item and give it a quantity.')); return }
    onAdd(ok)
    setBasket([]); basketNow.current = []
    onClose()
  }

  const toggleFacet = (f: Facet, value: string) => {
    setOffset(0); setActive(-1)
    if (f.key === 'brand') setBrands(bs => (bs.some(b => b.toLowerCase() === value.toLowerCase()) ? bs.filter(b => b.toLowerCase() !== value.toLowerCase()) : [...bs, value]))
    else if (f.key === 'cat') setCat(c => (c === value ? null : value))
    else {
      const k = f.key.slice(2)
      setAttrs(a => { const cur = a[k] ?? []; const next = cur.some(v => v.toLowerCase() === value.toLowerCase()) ? cur.filter(v => v.toLowerCase() !== value.toLowerCase()) : [...cur, value]; const { [k]: _, ...rest } = a; return next.length ? { ...rest, [k]: next } : rest })
    }
  }
  const isOn = (f: Facet, value: string) => f.key === 'brand' ? brands.some(b => b.toLowerCase() === value.toLowerCase()) : f.key === 'cat' ? cat === value : (attrs[f.key.slice(2)] ?? []).some(v => v.toLowerCase() === value.toLowerCase())
  const chips = [
    ...brands.map(b => ({ key: `brand:${b}`, label: `${t('Brand')}: ${b}`, off: () => setBrands(bs => bs.filter(x => x !== b)) })),
    ...(cat ? [{ key: 'cat', label: `${t('Category')}: ${res?.facets.find(f => f.key === 'cat')?.values.find(v => v.value === cat)?.label ?? cat}`, off: () => setCat(null) }] : []),
    ...Object.entries(attrs).flatMap(([k, vs]) => vs.map(v => ({ key: `a:${k}:${v}`, label: `${k}: ${v}`, off: () => setAttrs(a => { const n = (a[k] ?? []).filter(x => x !== v); const { [k]: _, ...rest } = a; return n.length ? { ...rest, [k]: n } : rest }) }))),
  ]
  const clearFilters = () => { setBrands([]); setCat(null); setAttrs({}); setOffset(0) }

  const rows = res?.items ?? []
  const peekSku = (peek && rows.some(r => r.sku === peek) ? peek : rows[active]?.sku ?? rows[0]?.sku) ?? null
  const focusRow = (i: number) => { setActive(i); listRef.current?.querySelectorAll<HTMLElement>('[data-row]')[i]?.focus() }
  const onSearchKey = (e: RKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' && rows.length) { e.preventDefault(); focusRow(0) }
    else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); addAll() }
    else if (e.key === 'Enter') {
      e.preventDefault()
      if (!q.trim()) return
      // the answer for this very text is here: an exact code goes in; otherwise wait for it (a scanner types fast)
      const fresh = !loading && resFor.current === q && res
      const hit = fresh ? res!.items.find(i => i.exact) : undefined
      if (hit) scanIn(hit)
      else if (fresh && res!.items.length === 1) toggle(res!.items[0]!)
      else if (!fresh) scanWanted.current = q
    }
  }
  const onRowKey = (e: RKeyboardEvent<HTMLElement>, i: number, it: PickItem) => {
    const b = inBasket(it.sku)
    // 28 Dec (client, on a phone): a digit typed in the quantity box went to the search box. A key pressed in the row's own
    // boxes and buttons is theirs; Ctrl+Enter still adds everything
    if (keyIsForControl(e.target, e.key) && !(e.key === 'Enter' && (e.ctrlKey || e.metaKey))) return
    if (e.key === 'ArrowDown') { e.preventDefault(); if (i + 1 < rows.length) focusRow(i + 1) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (i === 0) searchRef.current?.focus(); else focusRow(i - 1) }
    else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); addAll() }
    else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggle(it) }
    else if ((e.key === '+' || e.key === '=') && b) { e.preventDefault(); setB(it.sku, { qty: b.qty + 1 }) }
    else if (e.key === '-' && b) { e.preventDefault(); setB(it.sku, { qty: Math.max(1, b.qty - 1) }) }
    else if (e.key.length === 1 && /\S/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) { searchRef.current?.focus() }
  }

  // Esc closes the picker only, never the document under it
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); if (review) setReview(false); else onClose() } }
    window.addEventListener('keydown', k, true)
    return () => window.removeEventListener('keydown', k, true)
  }, [onClose, review])

  const total = res?.total ?? 0
  const facets = res?.facets ?? []
  const count = basket.length

  return createPortal(
    <div className="modal-wrap ip-wrap" data-testid="item-picker">
      <div className="drawer-backdrop" onClick={onClose} />
      <section className="ip-panel" role="dialog" aria-modal="true" aria-label={t('Find items')}>
        <header className="ip-head"><PopupBack onBack={onClose} />
          <div className="ip-title"><b>{t('Find items')}</b><span className="muted small">{ctx === 'buy' ? t('Purchase: items out of stock can still be ordered') : ctx === 'stock' ? t('Stock items only') : t('Sale: stock is checked')}</span></div>
          <div className="ip-modes" role="tablist">
            <button type="button" role="tab" aria-selected={mode === 'search'} className={`btn btn-sm ${mode === 'search' ? 'btn-on' : 'btn-ghost'}`} onClick={() => setMode('search')} data-testid="ip-mode-search"><Search size={14} /> {t('Search')}</button>
            <button type="button" role="tab" aria-selected={mode === 'paste'} className={`btn btn-sm ${mode === 'paste' ? 'btn-on' : 'btn-ghost'}`} onClick={() => setMode('paste')} data-testid="ip-mode-paste"><ClipboardPaste size={14} /> {t('Paste from Excel')}</button>
          </div>
          <button type="button" className="icon-btn" aria-label={t('Close')} onClick={onClose} data-testid="ip-close"><X size={18} /></button>
        </header>

        {mode === 'search' ? <div className={cx('ip-body', wide && 'ip-has-detail', wide && insight && 'ip-has-insight', filtersSide.off && 'ip-l-off', wide && detailSide.off && 'ip-r-off')}>
          <SlideSide s={filtersSide} stack={760} label="Filters" away="Slide the filters away" back="Slide the filters back" testid="ip-side"><aside className="ip-filters" aria-label={t('Filters')} data-testid="ip-filters">
            {facets.length === 0 && <p className="muted small">{t('Filters appear here from what you search: brand, category, colour, size and more.')}</p>}
            {facets.map((f, n) => <details key={f.key} open={(!phone && n < 4) || (f.values.some(v => isOn(f, v.value)) && !(phone && cat && view === 'table'))} className="ip-facet" data-testid={`ip-facet-${f.key}`}>
              <summary>{t(f.label)}</summary>
              <ul>{f.values.map(v => <li key={v.value}><label className="ip-fl">
                <input type="checkbox" checked={isOn(f, v.value)} onChange={() => toggleFacet(f, v.value)} data-testid={`ip-f-${f.key}-${v.value}`} />
                <span className="ip-fv">{v.label ?? v.value}</span><span className="muted small">{v.count}</span></label></li>)}</ul>
            </details>)}
          </aside></SlideSide>
          <div className="ip-main">
            <label className="ip-search"><Search size={16} aria-hidden />
              <input ref={searchRef} value={q} onChange={e => typeQ(e.target.value)} onKeyDown={onSearchKey} placeholder={t('Type any words, a code or scan a barcode: e.g. ball pen 0.7 blue')}
                aria-label={t('Search items')} data-testid="ip-search" autoComplete="off" spellCheck={false} />
              {q && <button type="button" className="icon-btn" aria-label={t('Clear search')} onClick={() => { typeQ(''); searchRef.current?.focus() }}><X size={14} /></button>}
            </label>
            {chips.length > 0 && <div className="ip-chips" data-testid="ip-chips">{chips.map(c => <button type="button" key={c.key} className="ip-chip" onClick={c.off} aria-label={`${t('Remove filter')} ${c.label}`}>{c.label} <X size={12} /></button>)}
              <button type="button" className="link small" onClick={clearFilters} data-testid="ip-clear-filters">{t('Clear filters')}</button></div>}
            {cat && <div className="ip-views" role="group" aria-label={t('Show as')}>
              <button type="button" className={`btn btn-sm ${view === 'list' ? 'btn-on' : 'btn-ghost'}`} aria-pressed={view === 'list'} onClick={() => setView('list')} data-testid="ip-view-list">{t('List')}</button>
              <button type="button" className={`btn btn-sm ${view === 'table' ? 'btn-on' : 'btn-ghost'}`} aria-pressed={view === 'table'} onClick={() => setView('table')} data-testid="ip-view-table">{t('Table with prices and stock')}</button>
            </div>}
            <div className="ip-count muted small" aria-live="polite" data-testid="ip-count">
              {err ? <span className="ip-err">{err}</span> : loading && !res ? t('Searching…') : <>{total ? `${shownAt + 1}–${Math.min(shownAt + PAGE, total)} ${t('of')} ${total}` : t('No items match')}{!q.trim() && total > 0 && server ? <span data-testid="ip-most-used"> · {t('most used first')}</span> : null}{ms != null && <span> · {ms} ms</span>}</>}
            </div>
            {/* 21 Dec: a typing mistake is corrected when nothing matches as typed, and the screen says what was searched */}
            {res?.correctedQ && !err && <div className="ip-corrected small" role="status" data-testid="ip-corrected">
              {t('No item has')} “{q.trim()}”. {t('Showing items for')} <b data-testid="ip-corrected-q">“{res.correctedQ}”</b>.
              {' '}<button type="button" className="link small" onClick={() => typeQ(res.correctedQ!)} data-testid="ip-use-corrected">{t('Search')} “{res.correctedQ}”</button>
            </div>}
            {cat && view === 'table' ? <CatTable rows={rows} inBasket={inBasket} refused={refused} toggle={toggle} setB={setB} avail={avail} seesBuying={seesBuying} answered={answered} loading={loading} onPeek={setPeek} /> :
            <div className="ip-list" ref={listRef} role="listbox" aria-multiselectable="true" aria-label={t('Items found')} aria-busy={loading || undefined} data-answered={answered ?? undefined} data-testid="ip-list">
              {rows.map((it, i) => {
                const b = inBasket(it.sku), why = refused(it.sku), av = avail(it), here = onDoc.get(it.sku)
                const u = b?.uom ?? defUnit(it), rate = rateOf?.(it.sku, u)
                const lacks = ctx === 'sell' && av != null && (b ? b.qty * factor(b) : 1) + (here ?? 0) > av
                return <div key={it.sku} data-row role="option" aria-selected={!!b} aria-disabled={!!why || undefined} tabIndex={active === i ? 0 : -1}
                  className={`ip-row${b ? ' on' : ''}${why ? ' off' : ''}${it.exact ? ' exact' : ''}`} onKeyDown={e => onRowKey(e, i, it)} onFocus={() => { setActive(i); setPeek(it.sku) }} {...mouseOver(() => setPeek(it.sku))} data-testid={`ip-row-${it.sku}`}>
                  <label className="ip-tick"><input type="checkbox" checked={!!b} disabled={!!why && !b} onChange={() => toggle(it)} aria-label={`${t('Select')} ${it.sku}`} data-testid={`ip-tick-${it.sku}`} tabIndex={-1} /></label>
                  <div className="ip-what" onClick={() => toggle(it)}>
                    <b>{it.name}{!wide && <> <RecordInfo kind="item" id={it.sku} name={it.name} testid={`ip-info-${it.sku}`} /></>}</b>
                    <span className="muted small ip-sub">{[it.sku, it.brand, it.catPath, it.partNumber && it.partNumber !== it.sku ? it.partNumber : ''].filter(Boolean).join(' · ')}</span>
                    {/* 14 Dec (owner's ask): the item's description under its code, cut to two lines; the full text on hover */}
                    {(() => { const d = toPlain(idx.items.get(it.sku)?.description ?? ''); return d ? <span className="ip-desc small muted" title={d} data-testid={`ip-desc-${it.sku}`}>{d}</span> : null })()}
                    {Object.keys(it.attrs).length > 0 && <span className="ip-attrs small">{Object.entries(it.attrs).map(([k, v]) => <span key={k}>{k}: <b>{v}</b></span>)}</span>}
                    {why && <span className="ip-why small">{why}</span>}
                    {it.exact && <span className="ip-badge">{t('Exact match')}</span>}
                    {!it.exact && (it.usedTimes ?? 0) >= 3 && <span className="ip-badge ip-often" title={`${it.usedTimes}×`} data-testid={`ip-often-${it.sku}`}>{t('Often used')}</span>}
                  </div>
                  <div className="ip-ctx small">
                    {av != null ? <span className={lacks ? 'ip-short' : av > 0 ? 'ip-instock' : 'ip-none'} data-testid={`ip-stock-${it.sku}`}>{fmtQty(av)} {it.uom} {t(wh || stockAt ? 'in this store' : 'in stock')}</span> : <span className="muted">{t('Not stocked')}</span>}
                    {/* 21 Dec: every store the user works in, not only the total, so they see where the stock is */}
                    {it.byWh && (it.byWh.length > 1 || (it.byWh.length === 1 && it.byWh[0]!.wh !== wh)) &&
                      <span className="muted ip-bywh" title={t('Stock in each store')} data-testid={`ip-bywh-${it.sku}`}>{it.byWh.map(w => `${w.name} ${fmtQty(w.qty)}`).join(' · ')}</span>}
                    {rate && <span data-testid={`ip-rate-${it.sku}`}>{rate} / {u}</span>}
                    {here ? <span className="muted">{fmtQty(here)} {it.uom} {t('already on this document')}</span> : null}
                    {ctx === 'buy' && av === 0 && <span className="muted">{t('Out of stock: can be ordered')}</span>}
                  </div>
                  {/* round 13 (15 Dec, phone): Add puts one in the basket, then − and + change it; − at one takes it out. Phone only. */}
                  {b ? <div className="ip-qty">
                    <button type="button" className="ip-step" onClick={() => (b.qty <= 1 ? toggle(it) : setB(it.sku, { qty: b.qty - 1 }))} aria-label={`${t(b.qty <= 1 ? 'Take out' : 'One less')} ${it.sku}`} data-testid={`ip-dec-${it.sku}`} tabIndex={-1}>{b.qty <= 1 ? <Trash2 size={15} /> : <Minus size={16} />}</button>
                    <input type="number" min={0} step="any" inputMode="decimal" value={b.qty || ''} onChange={e => setB(it.sku, { qty: Math.max(0, Number(e.target.value)) })} aria-label={`${t('Quantity for')} ${it.sku}`} data-testid={`ip-qty-${it.sku}`} />
                    <button type="button" className="ip-step" onClick={() => setB(it.sku, { qty: b.qty + 1 })} aria-label={`${t('One more')} ${it.sku}`} data-testid={`ip-inc-${it.sku}`} tabIndex={-1}><Plus size={16} /></button>
                    {b.units.length > 1 ? <select value={b.uom} data-nosearch onChange={e => setB(it.sku, { uom: e.target.value })} aria-label={`${t('Unit for')} ${it.sku}`} data-testid={`ip-uom-${it.sku}`}>
                      {b.units.map(x => <option key={x.uom} value={x.uom}>{x.factor === 1 ? x.uom : `${x.uom} (${x.factor} ${it.uom})`}</option>)}</select> : <span className="muted small">{b.uom}</span>}
                  </div> : <div className="ip-qty">{!why && <button type="button" className="ip-add1" onClick={() => toggle(it)} aria-label={`${t('Add')} ${it.sku}`} data-testid={`ip-add1-${it.sku}`} tabIndex={-1}><Plus size={16} /> {t('Add')}</button>}</div>}
                  {/* on a phone: under an item once added (or the only one found), so nothing moves under a finger about to tap */}
                  {!wide && (b || rows.length === 1) && <ItemBatches sku={it.sku} wh={wh ?? undefined} />}
                  {seesBuying && <Suppliers rows={sup[it.sku]} uom={it.uom} open={supOpen === it.sku} onToggle={() => setSupOpen(o => (o === it.sku ? null : it.sku))} sku={it.sku} buying={ctx === 'buy'} />}
                </div>
              })}
            </div>}
            {total > PAGE && <div className="ip-pager">
              <button type="button" className="btn btn-sm" disabled={offset === 0} onClick={() => { setOffset(Math.max(0, offset - PAGE)); setActive(-1) }} data-testid="ip-prev"><ChevronLeft size={14} /> {t('Previous')}</button>
              <span className="muted small">{t('Page')} {Math.floor(offset / PAGE) + 1} / {Math.ceil(total / PAGE)}</span>
              <button type="button" className="btn btn-sm" disabled={offset + PAGE >= total} onClick={() => { setOffset(offset + PAGE); setActive(-1) }} data-testid="ip-next">{t('Next')} <ChevronRight size={14} /></button>
            </div>}
          </div>
          {wide && <SlideSide s={detailSide} end label="Item details" away="Slide the item details away" back="Slide the item details back" testid="ip-info"><aside className="ip-detail" aria-label={t('Item details')} aria-live="polite" data-testid="ip-detail">
            {peekSku ? <><ItemBatches key={`ib-${peekSku}`} sku={peekSku} wh={wh ?? undefined} />{insight && <ItemInsight key={`ii-${peekSku}`} sku={peekSku} mode={insight.mode} party={insight.party} />}<RecordSummary key={peekSku} kind="item" id={peekSku} testid="ip-detail-rec" /></>
              : <p className="muted small">{t('Point at an item, or move to it with the arrow keys, to see all its details here.')}</p>}
          </aside></SlideSide>}
        </div> : <PasteRows ctx={ctx} local={local} server={server} allow={allow} onTake={(rs) => {
          setBasket(bs => {
            let out = [...bs]
            for (const r of rs) {
              const it = idx.items.get(r.sku!)
              const units = it ? [{ uom: it.uom, factor: 1 }, ...(it.uoms ?? []).map(u => ({ uom: u.uom, factor: u.factor }))] : [{ uom: r.uom ?? '', factor: 1 }]
              const uom = r.uom ?? (it ? (ctx === 'buy' ? it.buyUom : ctx === 'sell' ? it.sellUom : undefined) ?? it.uom : '')
              const ex = out.find(b => b.sku === r.sku)
              // one basket row per item: another unit for the same item is kept beside it, in that unit
              if (ex) out = out.map(b => (b === ex ? basketMore(b, uom, r.qty) : b))
              else out.push({ sku: r.sku!, name: r.name ?? r.sku!, uom, qty: r.qty, stockUom: it?.uom ?? uom, units, available: it && !it.kind ? stockAt?.(r.sku!) ?? null : null, kind: it?.kind ?? 'stock' })
            }
            return out
          })
          toast('ok', `${rs.length} ${t('rows put in the basket')}`)
          setMode('search'); setReview(true)
        }} />}

        <footer className="ip-foot" data-testid="ip-basket">
          <button type="button" className="btn btn-ghost" onClick={() => setReview(r => !r)} aria-expanded={review} disabled={!count} data-testid="ip-review">
            <ShoppingBasket size={16} /> <b data-testid="ip-selected-count">{count}</b> {t(count === 1 ? 'item selected' : 'items selected')}{count ? ` · ${review ? t('Hide') : t('Review')}` : ''}</button>
          {count > 0 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setBasket([])} data-testid="ip-clear-basket"><Trash2 size={14} /> {t('Clear')}</button>}
          <span className="ip-spacer" />
          <span className="muted small ip-keys">{t('↑↓ move · Space select · +/− quantity · Ctrl+Enter add')}</span>
          <button type="button" className="btn btn-primary" onClick={addAll} disabled={!count} data-testid="ip-add-selected"><Check size={16} /> {t('Add selected')}{count ? ` (${count})` : ''}</button>
          {review && count > 0 && <div className="ip-review" data-testid="ip-review-list">
            <table className="dt compact-table" data-phone="stack"><thead><tr><th>{t('Item')}</th><th className="num">{t('Quantity')}</th><th>{t('Unit')}</th><th>{t('Stock')}</th><th aria-label={t('Remove')} /></tr></thead>
              <tbody>{basket.map(b => <tr key={b.sku} data-testid={`ip-b-${b.sku}`}>
                <td className="ipb-item"><b>{b.sku}</b> <span className="muted small">{b.name}</span><ItemFacts sku={b.sku} /></td>
                <td className="num" data-label={t('Quantity')}><input type="number" min={0} step="any" className="amt" value={b.qty || ''} onChange={e => setB(b.sku, { qty: Math.max(0, Number(e.target.value)) })} aria-label={`${t('Quantity for')} ${b.sku}`} data-testid={`ip-bqty-${b.sku}`} />
                  {b.also?.map(a => <div key={a.uom} className="small" data-testid={`ip-balso-${b.sku}-${a.uom}`}>+ {fmtQty(a.qty)} {a.uom} <button type="button" className="icon-btn" aria-label={`${t('Remove')} ${a.qty} ${a.uom} ${b.sku}`} onClick={() => setB(b.sku, { also: b.also!.filter(x => x !== a) })}><X size={12} /></button></div>)}</td>
                <td data-label={t('Unit')}>{b.units.length > 1 ? <WrapSelect value={b.uom} data-nosearch onChange={e => setB(b.sku, { uom: e.target.value })} aria-label={`${t('Unit for')} ${b.sku}`} data-testid={`ip-buom-${b.sku}`}>{b.units.map(x => <option key={x.uom} value={x.uom}>{x.uom}</option>)}</WrapSelect> : b.uom}</td>
                <td data-label={t('Stock')}>{b.available == null ? <span className="muted">—</span> : short(b) ? <span className="ip-short" data-testid={`ip-bshort-${b.sku}`}>{t('Short')}: {fmtQty(b.available)} {b.stockUom} {t('available')}</span> : <span>{fmtQty(b.available)} {b.stockUom}</span>}</td>
                <td className="ipb-remove"><button type="button" className="icon-btn" aria-label={`${t('Remove')} ${b.sku}`} onClick={() => setBasket(bs => bs.filter(x => x.sku !== b.sku))} data-testid={`ip-bremove-${b.sku}`}><Trash2 size={14} /></button></td>
              </tr>)}</tbody></table>
          </div>}
        </footer>
      </section>
    </div>, document.body)
}

/** Rows pasted from a spreadsheet, checked before anything is added: matched rows go into the basket, the rest stay
 *  listed with the reason, and a row that matches several items lets the user choose one. */
function PasteRows({ ctx, local, server, allow, onTake }: {
  ctx: PickCtx; local: Parameters<typeof matchRows>[1]; server: boolean; allow?: (sku: string) => string | null
  onTake: (rows: MatchRow[]) => void
}) {
  const [text, setText] = useState('')
  const [rows, setRows] = useState<MatchRow[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const check = async () => {
    const parsed = parsePaste(text)
    if (!parsed.length) { setErr(t('Paste rows first: code or name, quantity, unit.')); return }
    setBusy(true); setErr('')
    try {
      const r = await matchRows(server, local, ctx, parsed)
      // the document's own rule, too (a transfer takes stock items only)
      setRows(r.map(x => { const why = x.status === 'matched' && x.sku ? allow?.(x.sku) : null; return why ? { ...x, status: 'notAllowed', reason: why } : x }))
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const choose = (row: number, sku: string) => setRows(rs => rs!.map(r => {
    if (r.row !== row) return r
    const c = r.candidates?.find(x => x.sku === sku)
    if (!c) return r
    const why = allow?.(sku)
    return why ? { ...r, sku, name: c.name, status: 'notAllowed', reason: why } : { ...r, sku, name: c.name, status: 'matched', reason: undefined }
  }))
  const good = rows?.filter(r => r.status === 'matched') ?? []
  const label: Record<MatchRow['status'], string> = { matched: 'Matched', notFound: 'Not found', notAllowed: 'Not allowed here', several: 'Several match', badUnit: 'Unknown unit' }
  return <div className="ip-paste" data-testid="ip-paste">
    <p className="muted small">{t('Copy the rows from Excel and paste them here: code, barcode or name in the first column, quantity in the second, unit (optional) in the third. Nothing is added until you check the rows.')}</p>
    <textarea value={text} onChange={e => { setText(e.target.value); setRows(null) }} rows={rows ? 4 : 10} placeholder={'FC-1423-BL\t10\tPKT\nA4 Copy Paper 80 GSM\t20\tREAM\n885085\t2'} aria-label={t('Rows pasted from Excel')} data-testid="ip-paste-text" />
    <div className="ip-paste-actions">
      <button type="button" className="btn" onClick={check} disabled={busy || !text.trim()} data-testid="ip-paste-check">{t('Check rows')}</button>
      {rows && <span className="small"><b>{good.length}</b> {t('of')} {rows.length} {t('rows matched')}</span>}
      {err && <span className="ip-err small">{err}</span>}
      <span className="ip-spacer" />
      {rows && <button type="button" className="btn btn-primary" disabled={!good.length} onClick={() => onTake(good)} data-testid="ip-paste-take">{t('Put matched rows in the basket')} ({good.length})</button>}
    </div>
    {rows && <table className="dt compact-table ip-paste-table" data-testid="ip-paste-preview"><thead><tr><th>#</th><th>{t('Pasted')}</th><th className="num">{t('Qty')}</th><th>{t('Unit')}</th><th>{t('Result')}</th></tr></thead>
      <tbody>{rows.map(r => <tr key={r.row} className={`ip-pr ip-pr-${r.status}`} data-testid={`ip-pr-${r.row}`}>
        <td>{r.row}</td><td>{r.code || <span className="muted">—</span>}</td><td className="num">{fmtQty(r.qty)}</td><td>{r.uom ?? <span className="muted">—</span>}</td>
        <td><b>{t(label[r.status])}</b>{r.sku && <> · {r.sku} <span className="muted">{r.name}</span><ItemFacts sku={r.sku} /></>}{r.reason && r.status !== 'matched' && <div className="muted small">{r.reason}</div>}
          {r.status === 'several' && <select data-nosearch defaultValue="" onChange={e => choose(r.row, e.target.value)} aria-label={`${t('Choose the item for row')} ${r.row}`} data-testid={`ip-pr-choose-${r.row}`}>
            <option value="">{t('Choose the item…')}</option>{r.candidates?.map(c => <option key={c.sku} value={c.sku}>{c.sku} · {c.name}</option>)}</select>}</td>
      </tr>)}</tbody></table>}
  </div>
}

/** Who an item was bought from: the latest supplier and price on one line, every supplier on opening it. The lowest last
 *  price is marked. Prices are net per stock unit in the base currency, with the document's own currency beside it. */
function Suppliers({ rows, uom, open, onToggle, sku, buying }: { rows: SupplierPrice[] | undefined; uom: string; open: boolean; onToggle: () => void; sku: string; buying: boolean }) {
  if (!rows) return <div className="ip-sup muted small" data-testid={`ip-sup-${sku}`}>{t('Checking suppliers…')}</div>
  if (!rows.length) return buying ? <div className="ip-sup muted small" data-testid={`ip-sup-${sku}`}>{t('Not bought before')}</div> : null
  const best = Math.min(...rows.map(r => Number(r.lastPrice)))
  const price = (r: SupplierPrice) => <>{fmtAED(Number(r.lastPrice))} / {uom}{r.lastPriceDoc && <span className="muted"> ({fmtFx(Number(r.lastPriceDoc), r.currency)})</span>}</>
  const doc = (r: SupplierPrice) => `${fmtDate(r.lastDate)} · ${r.lastDocNo}`
  const top = rows[0]!
  return <div className="ip-sup small" data-testid={`ip-sup-${sku}`}>
    <div className="ip-sup-line">
      <span className="muted">{t('Last bought from')}</span> <b>{top.supplierName}</b> <span>{price(top)}</span> <span className="muted">{doc(top)}</span>
      {rows.length > 1 && <button type="button" className="link small" onClick={onToggle} onKeyDown={e => e.stopPropagation()} aria-expanded={open} data-testid={`ip-sup-more-${sku}`}>{open ? t('Hide suppliers') : `${t('All')} ${rows.length} ${t('suppliers')}`}</button>}
    </div>
    {open && <table className="dt compact-table ip-sup-table" data-testid={`ip-sup-table-${sku}`}>
      <thead><tr><th>{t('Supplier')}</th><th className="num">{t('Last price')}</th><th>{t('Last bought')}</th><th className="num">{t('Lowest paid')}</th></tr></thead>
      <tbody>{[...rows].sort((a, b) => Number(a.lastPrice) - Number(b.lastPrice)).map(r => <tr key={r.supplierId} className={Number(r.lastPrice) === best ? 'ip-sup-best' : undefined}>
        <td className="nm-cell">{r.supplierName}{Number(r.lastPrice) === best && <span className="ip-badge ip-badge-best">{t('Lowest')}</span>}</td>
        <td className="num">{price(r)}</td><td>{doc(r)}</td><td className="num">{fmtAED(Number(r.lowestPrice))}<div className="muted small" data-testid="ip-sup-times">{r.times === 1 ? t('bought once') : `${t('bought')} ${r.times} ${t('times')}`}</div></td></tr>)}</tbody>
    </table>}
  </div>
}

/** A category's items side by side (21 Dec): one row per item, a column per attribute the items have, the selling price,
 *  the cost for roles that may see it, and the stock in each store the user works in. A tick puts the item in the basket,
 *  with its quantity beside it; Add then adds them all, as from the list. */
function CatTable({ rows, inBasket, refused, toggle, setB, avail, seesBuying, answered, loading, onPeek }: {
  rows: PickItem[]; inBasket: (sku: string) => Basket | undefined; refused: (sku: string) => string | null; toggle: (it: PickItem) => void
  setB: (sku: string, patch: Partial<Basket>) => void; avail: (it: PickItem) => number | null; seesBuying: boolean; answered: string | null; loading: boolean; onPeek: (sku: string) => void
}) {
  const { idx } = useApp()
  const attrKeys = [...new Set(rows.flatMap(r => Object.keys(r.attrs)))].slice(0, 8)
  const stores = [...new Map(rows.flatMap(r => r.byWh ?? []).map(w => [w.wh, w.name])).entries()]
  const costOf = (sku: string) => { const it = idx.items.get(sku); return seesBuying && it && !it.costHidden && it.cost > 0 ? it.cost : null }
  const showCost = rows.some(r => costOf(r.sku) != null)
  return <div className="ip-cat-wrap" aria-busy={loading || undefined} data-answered={answered ?? undefined} data-testid="ip-cat-table">
    <table className="dt ip-cat-table">
      <thead><tr>
        <th className="ip-ct-tick"><span className="sr-only">{t('Select')}</span></th><th className="ip-ct-item">{t('Item')}</th>
        {attrKeys.map(k => <th key={k}>{k}</th>)}
        <th className="num">{t('Price')}</th>{showCost && <th className="num" data-testid="ip-ct-cost-head">{t('Cost')}</th>}
        {stores.length ? stores.map(([w, name]) => <th key={w} className="num">{name}</th>) : <th className="num">{t('Stock')}</th>}
        <th className="num">{t('Qty')}</th>
      </tr></thead>
      <tbody>{rows.map(it => {
        const b = inBasket(it.sku), why = refused(it.sku), c = costOf(it.sku), av = avail(it)
        return <tr key={it.sku} className={b ? 'on' : undefined} {...mouseOver(() => onPeek(it.sku))} data-testid={`ip-ct-row-${it.sku}`}>
          <td className="ip-ct-tick"><input type="checkbox" checked={!!b} disabled={!!why && !b} onChange={() => toggle(it)} aria-label={`${t('Select')} ${it.sku}`} data-testid={`ip-ct-tick-${it.sku}`} /></td>
          <td className="ip-ct-item" onClick={() => !why && toggle(it)}><b>{it.name}</b><span className="muted small"> {it.sku}{it.brand ? ` · ${it.brand}` : ''}</span>{why && <span className="ip-why small"> {why}</span>}</td>
          {attrKeys.map(k => <td key={k} className="ip-ct-attr" data-label={k}>{it.attrs[k] ?? ''}</td>)}
          <td className="num" data-label={t('Price')} data-testid={`ip-ct-price-${it.sku}`}>{fmtAED(it.salePrice)}</td>
          {showCost && <td className="num" data-label={t('Cost')} data-testid={`ip-ct-cost-${it.sku}`}>{c != null ? fmtAED(c) : ''}</td>}
          {stores.length ? stores.map(([w, name]) => { const q = it.byWh?.find(x => x.wh === w)?.qty; return <td key={w} className="num ip-ct-st" data-label={name} data-testid={`ip-ct-stock-${it.sku}-${w}`}>{it.kind !== 'stock' ? '' : fmtQty(q ?? 0)}</td> })
            : <td className="num ip-ct-st" data-label={t('Stock')} data-testid={`ip-ct-stock-${it.sku}`}>{av == null ? '' : fmtQty(av)}</td>}
          <td className="num ip-ct-q" data-label={t('Qty')}>{b ? <input type="number" min={0} step="any" inputMode="decimal" value={b.qty || ''} onChange={e => setB(it.sku, { qty: Math.max(0, Number(e.target.value)) })} aria-label={`${t('Quantity for')} ${it.sku}`} data-testid={`ip-ct-qty-${it.sku}`} /> : ''}</td>
        </tr>
      })}</tbody>
    </table>
  </div>
}
