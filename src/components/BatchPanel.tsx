/* 29 Dec (client: "multiple batch entries in line items create a design issue"; owner: "make sure the line grid stays neat, clean
 * and compact"): a line shows its batches as one short button, whatever their number, and they are entered, chosen and read in a
 * panel at the side of the screen (from the bottom on a phone). One look on every form and on every saved document. */
import { useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, Check, ChevronDown, Layers } from 'lucide-react'
import { useApp } from '../lib/store'
import { t as tx, tf } from '../lib/i18n'
import { cx, fmtDate } from '../lib/util'
import { qtyInPacks, qtyWithUnit } from '../lib/units'
import { lotSaid, nearestExpiry, type SavedLot } from '../lib/lots'
import { Btn, Modal } from './ui'
import './BatchPick.css'

/** todo: a batch must still be entered; bad: something in it is not right; done: entered or chosen; auto: the nearest expiry goes by itself; read: a saved document. */
export type ChipState = 'todo' | 'bad' | 'done' | 'auto' | 'read'

/** The line's one button. `detail` names every batch, for a pointer resting on it and for a screen reader. */
export function BatchChip({ state, children, detail, label, testid, saidId, onClick, disabled, enterOpens }: {
  state: ChipState; children: ReactNode; detail?: string; label: string; testid: string; /** test id of the words on it */ saidId?: string
  onClick: (el: HTMLElement) => void; disabled?: boolean
  /** Enter opens it instead of going to the next line: something is still to be entered */ enterOpens?: boolean }) {
  return <button type="button" className={cx('bpick-btn', `is-${state}`)} onClick={e => onClick(e.currentTarget)} disabled={disabled} aria-haspopup="dialog" data-state={state}
    data-enter-opens={enterOpens ? '' : undefined} aria-label={detail ? `${label}: ${detail}` : label} title={detail || label} data-testid={testid} data-chosen={state === 'done' ? '1' : '0'}>
    {state === 'bad' || state === 'todo' ? <AlertCircle size={14} aria-hidden /> : <Layers size={14} aria-hidden />}
    <span className="bpick-said" data-testid={saidId}>{children}</span>
    {state === 'done' ? <Check size={14} className="bpick-tick" aria-hidden /> : <ChevronDown size={14} aria-hidden />}</button>
}

/** "B-102 · exp. 12 Jan 2027" on one row: a long batch number is cut short, never its expiry. */
export const OneBatch = ({ no, expiry }: { no: string; expiry?: string | null }) => <><b className="bpick-no">{no}</b>{expiry && <small className="bpick-exp">{tf('exp. {date}', { date: fmtDate(expiry) })}</small>}</>

/** The panel. It is drawn in the form the button is on (so what is typed counts as typed there), outside its line's row: the keys of
 *  the lines (Enter, arrows, Ctrl+D) do not reach into it. */
export function BatchPanel({ anchor, title, onClose, actions, children, testid }: { anchor: HTMLElement | null; title: string; onClose: () => void; actions: ReactNode; children: ReactNode; testid: string }) {
  const [host] = useState<HTMLElement>(() => anchor?.closest<HTMLElement>('.drawer-body') ?? document.body)
  return createPortal(<div className="batch-panel" onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()} onChange={e => e.stopPropagation()}>
    <Modal side title={title} onClose={onClose} testid={testid} actions={actions}>{children}</Modal></div>, host)
}

/** The batches of a saved document's line. One batch is said under the quantity; several are one button that lists them, nearest expiry first. */
export function BatchesShown({ sku, batches, testid }: { sku: string; batches?: readonly Partial<SavedLot>[] | null; testid: string }) {
  const { idx } = useApp()
  const [from, setFrom] = useState<HTMLElement | null>(null)
  const list = (batches ?? []).filter((b): b is SavedLot => !!b.batchNo), it = idx.items.get(sku)
  if (!list.length) return null
  if (list.length === 1) return <div className="muted small lot-said" data-testid={testid}>{lotSaid(list[0]!, fmtDate, false, it)}</div>
  const sorted = nearestExpiry(list), first = sorted[0]!.expiryDate ? sorted[0] : undefined
  return <div className="bpick">
    <BatchChip state="read" label={tf('Batches of {sku}', { sku })} detail={sorted.map(b => lotSaid(b, fmtDate, true, it)).join('; ')} testid={`${testid}-open`} onClick={setFrom}>{tf('{n} batches', { n: list.length })}</BatchChip>
    {from && <BatchPanel anchor={from} title={tf('Batches of {sku}', { sku })} testid="batch-list" onClose={() => setFrom(null)} actions={<Btn onClick={() => setFrom(null)} data-testid="batch-list-close">Close</Btn>}>
      <p className="muted small bpick-intro">{it?.name ?? ''}{list.every(b => b.qty !== undefined) && <> · {qtyWithUnit(it, list.reduce((s, b) => s + Number(b.qty), 0))}</>}</p>
      <ul className="bpick-list">{sorted.map(b => <li key={b.batchNo} data-testid={testid}>
        <div className="bpick-what"><b>{b.batchNo}</b>{b === first && <span className="flag flag-amber">{tx('Expires first')}</span>}<small className="muted">{b.expiryDate ? tf('Expires {date}', { date: fmtDate(b.expiryDate) }) : tx('No expiry date')}</small></div>
        {b.qty !== undefined && <b className="bpick-qty">{qtyInPacks(it, Number(b.qty))}</b>}</li>)}</ul>
    </BatchPanel>}
  </div>
}

/** Enter in a box of the panel goes to the next box, and from the last one it closes the panel. */
export function useEnterOn(done: () => void) {
  const box = useRef<HTMLDivElement>(null)
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing || !(e.target instanceof HTMLInputElement)) return
    e.preventDefault()
    const all = Array.from(box.current?.querySelectorAll<HTMLInputElement>('input:not([disabled])') ?? []), next = all[all.indexOf(e.target) + 1]
    if (next) { next.focus(); if (next.type !== 'date') next.select() } else done()
  }
  return { box, onKeyDown }
}
