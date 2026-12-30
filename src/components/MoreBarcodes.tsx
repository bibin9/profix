import { useRef, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { useApp } from '../lib/store'
import { t as tx, tf, tAttr } from '../lib/i18n'
import { BARCODE, barcodesOf, unitBarcodes, type UnitBarcode } from '../lib/barcodes'
import type { Item } from '../lib/types'
import { Modal } from './ui'
import { Btn } from '../drawers/common'

/** 30 Dec (client): "multiple barcodes for one unit, but don't make it confusing". Under a unit's barcode box there is one small
 *  link, shown once the unit has a barcode; the further barcodes are kept in a side panel, not on the form. */
export function MoreBarcodes({ item, uom, onChange, testid }: { item: Item; uom: string; onChange: (more: UnitBarcode[]) => void; testid: string }) {
  const { idx } = useApp()
  const [open, setOpen] = useState(false), [code, setCode] = useState(''), [bad, setBad] = useState('')
  const box = useRef<HTMLInputElement>(null)
  const mine = unitBarcodes(item, uom), more = (item.moreBarcodes ?? []).filter(b => b.uom === uom)
  if (!uom || !mine.length) return null
  const close = () => { setOpen(false); setCode(''); setBad('') }
  /** Adds what is typed. False: it cannot be added, and the panel says why. */
  const add = () => {
    const c = code.trim(), low = c.toLowerCase()
    if (!c) return true
    const here = barcodesOf(item).find(b => b.barcode.toLowerCase() === low)
    const other = [...idx.data.items, ...(idx.data.inactiveItems ?? [])].find(i => i.sku !== item.sku && barcodesOf(i).some(b => b.barcode.toLowerCase() === low))
    const why = !BARCODE.test(c) ? tx('A barcode has 4 to 40 letters, digits or dashes.') : here ? tf('{code} is already on this item, for {uom}.', { code: c, uom: here.uom }) : other ? tf('{code} already belongs to {sku}.', { code: c, sku: other.sku }) : ''
    setBad(why)
    if (why) { box.current?.select(); return false }
    onChange([...(item.moreBarcodes ?? []), { uom, barcode: c }]); setCode('')
    return true
  }
  return <>
    <button type="button" className="link small more-codes" onClick={() => setOpen(true)} data-testid={`${testid}-more`}>{more.length ? tf('+{n} more', { n: more.length }) : tx('+ Another barcode')}</button>
    {open && <Modal side title={tf('Barcodes of {uom}', { uom })} onClose={close} testid="more-barcodes" actions={<Btn variant="primary" onClick={() => { if (add()) close() }} data-testid="mb-done">Done</Btn>}>
      <p className="small muted">{tf('The same {uom} can carry another barcode, such as in new packing. Scanning any of these picks one {uom}.', { uom })}</p>
      <ul className="plain mb-list" data-testid="mb-list">{mine.map(c => <li key={c}><b dir="ltr">{c}</b>
        {more.some(b => b.barcode === c) ? <button type="button" className="icon-btn" aria-label={tf('Remove barcode {code}', { code: c })} onClick={() => { onChange((item.moreBarcodes ?? []).filter(b => b.barcode !== c)); setBad('') }} data-testid={`mb-remove-${c}`}><Trash2 size={15} /></button>
          : <span className="small muted">{tx('Main')}</span>}</li>)}</ul>
      <div className="mb-add"><input ref={box} autoFocus value={code} onChange={e => { setCode(e.target.value); setBad('') }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); add() } }}
        placeholder={tAttr('Type or scan')} aria-label={tAttr('Another barcode')} aria-invalid={!!bad || undefined} data-testid="mb-code" /><Btn onClick={add} disabled={!code.trim()} data-testid="mb-add">Add</Btn></div>
      {bad && <p className="small neg" role="alert" data-testid="mb-bad">{bad}</p>}
      <p className="small muted">{tx('They are saved when you save the item.')}</p>
    </Modal>}
  </>
}
