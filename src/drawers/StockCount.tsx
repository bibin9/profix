/* Stock count (moved out of the page on 22 Dec so a saved count can be opened again): the sheet is the same on the page and in
 * the Edit panel of a count saved as a draft. PROfixs save concept: Save keeps the counted quantities as a draft; Submit posts the
 * differences, worked out on the server against the stock at that moment. */
import { tAttr } from '../lib/i18n'
import { useMemo, useState } from 'react'
import { MasterSelect } from '../components/MasterSelect'
import { compound, compoundHint, factorOf, findByCode, growChars, growOnFocus, parseQty, qtyTip } from '../lib/units'
import { useApp } from '../lib/store'
import { countSheet } from '../lib/stock'
import { asDraft, isDraftSaved, stockCountOnServer, type DraftEdit } from '../lib/server'
import { Drawer } from '../components/ui'
import { Btn, Actions } from './common'
import { cx, fmtAED, round2, round4, today } from '../lib/util'
import { t, tCount, tf } from '../lib/i18n'
import { hasWords, searchWords } from '../lib/rowSearch'
import { usePages } from '../components/PagedRows'
import { BatchBoxes, LotGapNote } from '../components/BatchBoxes'
import { lotGap, type Lot } from '../lib/lots'
import { draftTitle } from '../lib/draftTitle'

/** What is counted: the warehouse, the quantities typed, and the differences they make. */
export function useCount(draft?: DraftEdit) {
  const { idx, server, serverAct, openDrawer, branchesAllowed } = useApp()
  const f = (draft?.form ?? {}) as { wh?: string; counts?: Record<string, string>; lots?: Record<string, Lot> }
  // on the server a store can be counted only in the user's own branches
  const whs = server ? idx.data.warehouses.filter(w => branchesAllowed === 'all' || branchesAllowed.includes(w.branchId)) : idx.data.warehouses
  const [wh, setWh] = useState(f.wh ?? whs[0]?.id ?? '')
  const [counts, setCounts] = useState<Record<string, string>>(f.counts ?? {})
  // 27 Dec: more counted than the system holds comes into stock, so an item tracked by batch says which batch the extra is from
  const [lots, setLots] = useState<Record<string, Lot>>(f.lots ?? {})
  const [blind, setBlind] = useState(false)
  const [q, setQ] = useState('')
  /** what the last scan did, said under the toolbar */
  const [scanned, setScanned] = useState<{ ok: boolean; text: string } | null>(null)
  const sheet = useMemo(() => countSheet(idx.data, wh), [idx, wh])
  // a count can be typed in mixed units for packed items: "3 CTN 2 BOX 7"
  const read = (sku: string): number | null => { const c = counts[sku]; if (c === undefined || c === '') return null; const it = idx.items.get(sku); try { return it?.uoms?.length ? parseQty(it, c) : Number.isFinite(Number(c)) ? Number(c) : null } catch { return null } }
  const entered = sheet.filter(s => read(s.sku) !== null)
  const diffs = entered.map(s => ({ ...s, counted: read(s.sku)!, diff: read(s.sku)! - s.book })).filter(s => s.diff !== 0)
  const value = round2(diffs.reduce((s, x) => s + x.diff * x.cost, 0))
  const gap = server ? lotGap(idx.data, idx.items, diffs.map(d => ({ sku: d.sku, qty: d.diff, lot: lots[d.sku] }))) : ''
  // every word typed, in any order, in the SKU or name; or the whole barcode, as a scanner gives it
  const words = searchWords(q)
  const code = q.trim() ? findByCode(idx.data.items, q)?.it.sku : undefined
  const shown = sheet.filter(s => !words.length || hasWords(`${s.sku} ${s.name}`, words) || s.sku === code)
  const pickWh = (v: string) => { setWh(v); setCounts({}); setLots({}); setScanned(null) }
  /** A barcode scanned (it ends with Enter) is one more of what it is printed on: a carton's adds a carton to the count. */
  const scan = () => {
    const hit = findByCode(idx.data.items, q)
    if (!hit) { if (q.trim() && !shown.length) setScanned({ ok: false, text: tf('Barcode {code} is not in the item master.', { code: q.trim() }) }); return }
    const { it, uom } = hit
    if (!sheet.some(s => s.sku === it.sku)) { setScanned({ ok: false, text: tf('{sku} has never been in stock in {wh}, so it is not on this count sheet.', { sku: it.sku, wh: idx.whs.get(wh)?.name ?? wh }) }); return }
    const typed = counts[it.sku], had = read(it.sku)
    if (typed && had === null) { setScanned({ ok: false, text: tf('Correct the quantity typed for {sku} first, then scan again.', { sku: it.sku }) }); return }
    const n = round4((had ?? 0) + factorOf(it, uom)), now = compound(it, n)
    setCounts(c => ({ ...c, [it.sku]: it.uoms?.length ? now : String(n) }))
    setScanned({ ok: true, text: tf('Added 1 {uom} of {sku}. Counted so far: {qty}.', { uom, sku: it.sku, qty: now }) })
  }
  // one Save (22 Dec): kept as a draft, with what the system showed for each item so a later movement can be pointed out
  const save = () => {
    let kept = false
    const lines = entered.map(s => ({ sku: s.sku, qty: read(s.sku)!, ...(read(s.sku)! > s.book && lots[s.sku] ? { lot: lots[s.sku], over: read(s.sku)! - s.book } : {}) }))
    void serverAct(async () => {
      const r = await asDraft({ docType: 'stock_count', edit: draft, form: { wh, counts, lots, system: Object.fromEntries(entered.map(s => [s.sku, s.book])) },
        summary: { party: idx.whs.get(wh)?.name ?? '', date: today(), text: tf('{n} items counted, {d} differences', { n: entered.length, d: diffs.length }) } }, () => stockCountOnServer(wh, lines))
      kept = isDraftSaved(r)
      return r
    }, r => r.differences ? `Count posted as ${r.docNo}. ${r.differences} difference${r.differences === 1 ? '' : 's'} booked to Stock Adjustments.` : `Count recorded: all ${r.counted} items match the books, nothing to post.`)
      .then(r => { if (kept || r) { setCounts({}); setLots({}) } if (r?.id) openDrawer({ kind: 'ste', id: r.id }, !!draft) })
  }
  return { whs, wh, pickWh, counts, setCounts, blind, setBlind, q, setQ, sheet, read, entered, diffs, value, shown, save, lots, setLots, gap, scan, scanned }
}

export function CountSheet({ c: { whs, wh, pickWh, counts, setCounts, blind, setBlind, q, setQ, sheet, read, diffs, value, shown, lots, setLots, gap, scan, scanned } }: { c: ReturnType<typeof useCount> }) {
  const { idx } = useApp()
  // the quantities typed are kept by item, so turning the page or searching loses none of them
  const pages = usePages(shown, 'Stock Count', `${wh}|${q}`)
  return <>
      <div className="toolbar slim">
        <label className="tf"><span>{t('Warehouse')}</span><MasterSelect kind="warehouse" newOnServer value={wh} onChange={pickWh} testid="count-wh">{whs.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></label>
        <label className="tf"><span>{t('Find or scan')}</span><input value={q} onChange={e => setQ(e.target.value)} placeholder={tAttr('SKU, name or barcode')} title={tAttr('Scan a piece, box or carton: each scan adds one of it to the count')} data-testid="count-scan"
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); scan(); e.currentTarget.select() } }} /></label>
        <label className="check-row" style={{ margin: 0 }}><input type="checkbox" checked={blind} onChange={e => setBlind(e.target.checked)} data-testid="count-blind" /> {t('Blind count (hide system quantities)')}</label>
        <Btn size="sm" onClick={() => setCounts(Object.fromEntries(sheet.map(s => [s.sku, String(s.book)])))} data-testid="count-fill">Fill with system quantities</Btn>
        <div className={cx('ob-check', diffs.length ? 'warn' : 'ok')} data-testid="count-summary"><span>{tCount(diffs.length, 'difference', 'differences')}</span><b>{fmtAED(value)}</b></div>
      </div>
      {scanned && <p className={cx('small count-scanned', scanned.ok ? 'muted' : 'neg')} role="status" data-testid="count-scanned">{scanned.text}</p>}
      <LotGapNote gap={gap} testid="count-lot-gap" />
      <div className="card table-card"><table className="dt line-table line-cards"><thead><tr><th>SKU</th><th>{t('Item')}</th><th>{t('Unit')}</th>{!blind && <th className="num">{t('System')}</th>}<th className="num">{t('Counted')}</th>{!blind && <th className="num">{t('Difference')}</th>}{!blind && <th className="num">{t('Value')}</th>}</tr></thead><tbody>
        {!shown.length && <tr><td colSpan={7} className="empty-cell">{t('No records match these filters.')}</td></tr>}
        {pages.rows.map(s => { const c = counts[s.sku]; const it = idx.items.get(s.sku); const packed = !!it?.uoms?.length; const n = read(s.sku); const diff = n === null ? null : n - s.book; const bad = c !== undefined && c !== '' && n === null
          return <tr key={s.sku} className={diff ? 'row-warn' : undefined}><td className="lc-item"><b>{s.sku}</b></td><td className="lc-info">{s.name}</td><td data-label={t('Unit')}>{s.uom}{packed && <div className="muted small">{it!.uoms!.map(u => `${u.uom} ${u.factor}`).join(' · ')}</div>}</td>{!blind && <td className="num" data-label={t('System')}>{s.book}{packed && compoundHint(it, s.book) && <div className="muted small">{compoundHint(it, s.book)}</div>}</td>}
            <td className="num lc-info" data-label={t('Counted')}>{packed
              ? <><span className="qty-mix-wrap"><input dir="ltr" className={cx('amt qty-mix', bad && 'input-bad')} value={c ?? ''} placeholder={`e.g. 2 ${it!.uoms![it!.uoms!.length - 1].uom} 3 ${it!.uom}`} onChange={e => setCounts({ ...counts, [s.sku]: e.target.value })} aria-label={`${tAttr('Counted')} ${s.sku}`} data-testid={`count-${s.sku}`} title={qtyTip(it, n ?? 0, { mix: true })} style={growChars(c ?? '', `e.g. 2 ${it!.uoms![it!.uoms!.length - 1].uom} 3 ${it!.uom}`)} onFocus={growOnFocus} /></span>{n !== null && /[a-z]/i.test(c ?? '') && <div className="muted small" data-testid={`count-eq-${s.sku}`}>= {n} {it!.uom}</div>}</>
              : <input type="number" min={0} className="amt" value={c ?? ''} onChange={e => setCounts({ ...counts, [s.sku]: e.target.value })} aria-label={`${tAttr('Counted')} ${s.sku}`} data-testid={`count-${s.sku}`} />}
              {!!diff && diff > 0 && <BatchBoxes sku={s.sku} qty={diff} lot={lots[s.sku]} onChange={lot => setLots(x => ({ ...x, [s.sku]: lot }))} testid="count" />}</td>
            {!blind && <td data-label={t('Difference')} className={cx('num', !!diff && diff < 0 && 'bad-text')}>{diff === null ? '' : diff > 0 ? `+${diff}` : diff}</td>}{!blind && <td className="num" data-label={t('Value')}>{diff ? fmtAED(diff * s.cost) : ''}</td>}</tr> })}
      </tbody></table>{pages.pager}</div>
  </>
}

/** Edit on a count saved as a draft: the same sheet with what was counted; Save keeps it a draft. */
export function CountEdit({ draft }: { draft: DraftEdit }) {
  const { busy } = useApp()
  const c = useCount(draft)
  return (
    <Drawer wide title={draftTitle(draft, 'stock count', 'Stock Count')}
      footer={<Actions><Btn perm={['inventory', 'post']} variant="primary" title={c.gap || undefined} disabled={busy || !c.entered.length || !!c.gap} onClick={c.save} data-testid="count-save">{tf('Save ({n} counted)', { n: c.entered.length })}</Btn></Actions>}>
      <CountSheet c={c} />
    </Drawer>
  )
}
