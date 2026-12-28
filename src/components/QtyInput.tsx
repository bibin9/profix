import { useState } from 'react'
import type { Item } from '../lib/types'
import { t as tx } from '../lib/i18n'
import { BAD_QTY, badQty, compoundHint, growChars, growOnFocus, packText, parseQty, qtyTip } from '../lib/units'
import { cx, fmtQty } from '../lib/util'

/** A quantity in stock units. For items packed in boxes or cartons it also takes mixed units such as "2 CTN 3 BOX 5",
 *  and shows what that comes to; a bare number is in the stock unit. */
export function QtyInput({ it, value, onChange, max, testid, label }: { it?: Item; value: number; onChange: (n: number) => void; max?: number; testid?: string; label: string }) {
  // the typed text, kept only while it still matches the value (a receipt that resets the value clears it)
  const [typed, setTyped] = useState<{ text: string; n: number } | null>(null)
  const draft = typed && typed.n === value ? typed.text : null
  const packed = !!it?.uoms?.length || !!it?.paper
  if (!packed || !it) return <input type="number" className="amt" min={0} max={max} step={1} value={value} aria-label={label} data-testid={testid} onChange={e => onChange(Math.max(0, Math.floor(Number(e.target.value))))} />
  let bad = false, n = value
  if (draft !== null) { try { n = parseQty(it, draft) } catch { bad = true } }
  return <span className="qty-inline">
    <span className="qty-mix-wrap"><input dir="ltr" className={cx('amt qty-mix', bad && 'input-bad')} value={draft ?? String(value)} placeholder={it.paper ? 'e.g. 10 REAM or 250 KG' : `e.g. 1 ${it.uoms![it.uoms!.length - 1].uom} 5`} aria-label={label} data-testid={testid}
      title={qtyTip(it, n, { mix: true }) || undefined} style={growChars(draft ?? String(value), it.paper ? 'e.g. 10 REAM or 250 KG' : `e.g. 1 ${it.uoms![it.uoms!.length - 1].uom} 5`)} onFocus={growOnFocus}
      onChange={e => { const v = e.target.value; let q = 0; try { q = parseQty(it, v) } catch { q = 0 } setTyped({ text: v, n: q }); onChange(q) }} /></span>
    {draft !== null && /[a-z]/i.test(draft) && <small className={cx('muted', bad && 'bad-text')} data-testid={testid ? `${testid}-eq` : undefined}>{bad ? 'Not understood' : `= ${n} ${it.uom}`}</small>}
  </span>
}

/** 28 Dec: the quantity of a batch, typed in any of the item's units ("2 CTN 3 BOX", "324") and kept in the stock unit. It reads
 *  in packs when it is not being typed, and always says what it comes to underneath. A plain number box for an item without packs.
 *  It draws the box and its note side by side, so a label or a cell around it lays them out as it does any box. */
export function PackQty({ it, value, onChange, max, testid, label, placeholder, className, required }: { it?: Item; value: string; onChange: (v: string) => void; max?: number; testid: string; label: string; placeholder?: number; className?: string; required?: boolean }) {
  // the typed text, kept while it still matches the value
  const [typed, setTyped] = useState<{ text: string; v: string } | null>(null)
  if (!it?.uoms?.length) return <input type="number" min={0} max={max} step="any" inputMode="decimal" className={className} value={value} placeholder={placeholder === undefined ? undefined : String(placeholder)} aria-label={label} required={required} data-testid={testid} onChange={e => onChange(e.target.value)} />
  const bad = badQty(value), n = Number(value) || 0
  const text = typed && typed.v === value ? typed.text : value === '' || bad ? '' : packText(it, n)
  const hint = placeholder === undefined ? '' : packText(it, placeholder)
  const pack = compoundHint(it, n)
  return <>
    <span className="qty-mix-wrap pack-qty"><input dir="ltr" className={cx('qty-mix', className, bad && 'input-bad')} value={text} placeholder={hint} aria-label={label} aria-invalid={bad || undefined} required={required} data-testid={testid} autoComplete="off"
      title={qtyTip(it, n, { mix: true })} style={growChars(text, hint)} onFocus={growOnFocus}
      onChange={e => { const s = e.target.value; let v = ''; if (s.trim()) { try { v = String(parseQty(it, s)) } catch { v = BAD_QTY } } setTyped({ text: s, v }); onChange(v) }} /></span>
    {(bad || n > 0) && <small className={cx('pack-qty-eq', bad ? 'bad-text' : 'muted')} role="status" data-testid={`${testid}-eq`}>{bad ? tx('Not understood') : /[a-z]/i.test(text) ? pack ? <bdi dir="ltr">{`= ${fmtQty(n)} ${it.uom}`}</bdi> : '' : <bdi dir="ltr">{`= ${pack || `${fmtQty(n)} ${it.uom}`}`}</bdi>}</small>}
  </>
}
