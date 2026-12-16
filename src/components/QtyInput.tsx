import { useState } from 'react'
import type { Item } from '../lib/types'
import { growChars, growOnFocus, parseQty, qtyTip } from '../lib/units'
import { cx } from '../lib/util'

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
    <span className="qty-mix-wrap"><input className={cx('amt qty-mix', bad && 'input-bad')} value={draft ?? String(value)} placeholder={it.paper ? 'e.g. 10 REAM or 250 KG' : `e.g. 1 ${it.uoms![it.uoms!.length - 1].uom} 5`} aria-label={label} data-testid={testid}
      title={qtyTip(it, n, { mix: true }) || undefined} style={growChars(draft ?? String(value), it.paper ? 'e.g. 10 REAM or 250 KG' : `e.g. 1 ${it.uoms![it.uoms!.length - 1].uom} 5`)} onFocus={growOnFocus}
      onChange={e => { const v = e.target.value; let q = 0; try { q = parseQty(it, v) } catch { q = 0 } setTyped({ text: v, n: q }); onChange(q) }} /></span>
    {draft !== null && /[a-z]/i.test(draft) && <small className={cx('muted', bad && 'bad-text')} data-testid={testid ? `${testid}-eq` : undefined}>{bad ? 'Not understood' : `= ${n} ${it.uom}`}</small>}
  </span>
}
