import { tAttr } from '../lib/i18n'
import { Fragment, useRef, useState } from 'react'
import { Check, Minus, Printer, X } from 'lucide-react'
import { EDITIONS, type EditionId } from '../lib/industry'
import { differs, editionGroups, editionSheetHtml, indNames } from '../lib/editions'
import { printHtml } from '../lib/printDoc'
import { AiBadge } from './AiBadge'
import { PopupBack, useFocusInside } from './ui'
import { cx } from '../lib/util'

/** Starter, Business and Enterprise side by side, feature by feature. */
export function EditionCompare({ onClose, current }: { onClose: () => void; current?: EditionId; company?: string }) {
  const [diffOnly, setDiffOnly] = useState(false)
  const groups = editionGroups().map(g => ({ ...g, rows: diffOnly ? g.rows.filter(differs) : g.rows })).filter(g => g.rows.length)
  const v = (x: boolean | string) => x === true ? <Check size={16} aria-label="Included" /> : x === false ? <Minus size={14} aria-label="Not included" /> : <span className="small">{x}</span>
  const box = useRef<HTMLDivElement>(null)
  useFocusInside(box)
  return (
    <div className="modal-wrap" role="dialog" aria-modal="true" aria-label={tAttr('Compare editions')} data-testid="ed-compare" onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }}>
      <div className="drawer-backdrop" onClick={onClose} />
      <div className="modal ed-modal modal-full" ref={box} tabIndex={-1}>
        <div className="ed-top"><PopupBack onBack={onClose} /><h2>Compare editions</h2>
          <label className="small ed-diff"><input type="checkbox" checked={diffOnly} onChange={e => setDiffOnly(e.target.checked)} data-testid="ed-diff" /> Only what differs</label>
          <button className="btn" onClick={() => printHtml(editionSheetHtml(), 'editions')} data-testid="ed-print"><Printer size={15} /> Print or save as PDF</button>
          <button className="icon-btn" onClick={onClose} aria-label={tAttr('Close')} data-testid="ed-close"><X size={18} /></button></div>
        <div className="ed-cards">{EDITIONS.map(e => <div key={e.id} className={cx('ed-card', current === e.id && 'on')}><b>{e.name}</b> <span className="muted small">{e.who}</span>{current === e.id && <span className="ed-cur small">Current</span>}<p className="small muted">{e.blurb}</p></div>)}</div>
        <div className="ed-scroll">
          <table className="dt ed-table">
            <thead><tr><th>Feature</th>{EDITIONS.map(e => <th key={e.id} className={cx('ed-col', current === e.id && 'on')}>{e.name}</th>)}</tr></thead>
            <tbody>{groups.map(g => <Fragment key={g.id}>
              <tr className="ed-group"><th colSpan={4}>{g.label}</th></tr>
              {g.rows.map((r, i) => <tr key={g.id + i} className={cx(differs(r) && 'ed-differs')} data-testid={`ed-row-${g.id}-${i}`}>
                <td>{r.ai && <AiBadge />} {r.label}{indNames(r.inds) && <span className="ed-ind">{indNames(r.inds)}</span>}{r.note && <span className="muted small"> · {r.note}</span>}</td>
                {EDITIONS.map(e => <td key={e.id} className={cx('ed-col', r.ed[e.id] === true && 'yes', current === e.id && 'on')}>{v(r.ed[e.id])}</td>)}</tr>)}
            </Fragment>)}</tbody>
          </table>
        </div>
        <p className="small muted">Screens tagged with an industry appear only for companies in that industry. Change edition any time; data is never deleted.</p>
      </div>
    </div>
  )
}
