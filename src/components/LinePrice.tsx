import { useEffect, useRef, useState } from 'react'
import { t as tr } from '../lib/i18n'
import { useApp } from '../lib/store'
import { itemFactsOf } from '../lib/itemFacts'
import { withTax, withoutTax } from '../lib/priceTax'

/** The second half of a unit price (client, 25 Dec): the same price with tax, beside the box for the price without tax. Typing
 *  in either works out the other. `excl` is the price without tax as the box above shows it. */
export function WithTax({ sku, excl, rate, onExcl, disabled, testid, bare, row }: { /** only the box: on a line it has its own With tax column */ bare?: boolean; /** beside the first box, not under it */ row?: boolean; sku: string; excl: number | undefined; rate: number; onExcl: (excl: number) => void; disabled?: boolean; testid?: string }) {
  const pct = Math.round(rate * 10000) / 100
  // What is being typed stays as typed while the price still comes from it, so a minus figure or too many decimals gets its
  // note (fieldLimits.ts) and holds the save, where it was turned into 0 or rounded with nothing said (26 Dec).
  const [typed, setTyped] = useState<string | null>(null)
  const ref = useRef<HTMLInputElement>(null)
  const own = typed != null && Math.abs((excl ?? 0) - withoutTax(Number(typed), rate)) < 1e-6
  const value = own ? typed : excl == null || Number.isNaN(excl) ? '' : withTax(excl, rate)
  // the price was put right in the other box: the note here is looked at again
  useEffect(() => { if (!own && ref.current?.dataset.fieldNote) ref.current.dispatchEvent(new Event('change', { bubbles: true })) }, [own, value])
  const box = <input ref={ref} type="number" min={0} step={0.01} inputMode="decimal" className="amt" disabled={disabled} value={value}
      aria-label={`${tr('With tax')} ${sku}`} title={`${tr('With tax')} (${pct}%)`} data-testid={testid ?? `amti-${sku}`}
      onChange={e => { setTyped(e.target.value); onExcl(withoutTax(Number(e.target.value), rate)) }}
      onBlur={e => { if (e.target.validity.valid) setTyped(null) }} />
  if (bare) return box
  return <span className={row ? 'amt-tax amt-tax-row' : 'amt-tax'}>
    {!row && <small className="muted" aria-hidden="true">{tr('Without tax')}</small>}
    {box}
    <small className="muted" aria-hidden="true">{tr('With tax')} {pct}%</small>
  </span>
}

/** The item's description on a document line: the item master's to start with, and it can be changed for this document only.
 *  Cleared, it goes back to the item master's. */
export function DescInput({ sku, desc, onChange, disabled }: { sku: string; desc?: string; onChange: (desc: string | undefined) => void; disabled?: boolean }) {
  const { idx } = useApp()
  const it = idx.items.get(sku), master = itemFactsOf(it).description
  const value = desc != null && desc.trim().toLowerCase() !== it?.name.trim().toLowerCase() ? desc : master
  return <textarea className="line-desc small" rows={1} maxLength={2000} value={value} disabled={disabled} placeholder={tr('Description')} aria-label={`${tr('Description')} ${sku}`}
    title={tr('From the item master. Change it here for this document only.')} data-testid={`desc-${sku}`} onChange={e => onChange(e.target.value)} onBlur={e => { if (!e.target.value.trim()) onChange(master || undefined) }} />
}
