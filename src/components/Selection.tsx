import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Trash2, Download, X } from 'lucide-react'
import { useApp } from '../lib/store'
import { api } from '../lib/server'
import { t, tf } from '../lib/i18n'
import { cx, csvEscape, downloadText, today } from '../lib/util'
import { actingOn, outcomeLine, pageState, prune, setMany, toggle, togglePage, type BulkOutcome, type PageState } from '../lib/selection'
import { Btn, Modal } from './ui'
import type { DeleteCheck } from './DeleteRecord'
import { cellValue, type Col, type Row } from './DataTable'

/*
 * Multi-select on lists and line grids (BRD v1.2: BR-62, BR-65, BR-66). See lib/selection for the scope rules.
 * A list that offers bulk actions shows a tick box on each row and one in the header; once anything is ticked a bar
 * above the table says how many, offers the actions that fit, and clears the selection. Nothing changes until an action
 * is pressed, and a destructive one asks first.
 */

export interface Selection {
  ids: ReadonlySet<string>
  has: (id: string) => boolean
  toggle: (id: string) => void
  setMany: (ids: readonly string[], on: boolean) => void
  togglePage: (shown: readonly string[]) => void
  pageState: (shown: readonly string[]) => PageState
  clear: () => void
  size: number
}

/** A selection of explicit ids. exists: ids that no longer exist drop out (a record deleted or gone on reload). */
export function useSelection(exists?: (id: string) => boolean): Selection {
  const [ids, setIds] = useState<ReadonlySet<string>>(() => new Set())
  const live = exists ? prune(ids, exists) : ids
  useEffect(() => { if (live !== ids) setIds(live) }, [live, ids])
  return {
    ids: live, size: live.size, has: id => live.has(id),
    toggle: id => setIds(s => toggle(s, id)),
    setMany: (xs, on) => setIds(s => setMany(s, xs, on)),
    togglePage: shown => setIds(s => togglePage(s, shown)),
    pageState: shown => pageState(live, shown),
    clear: () => setIds(new Set()),
  }
}

/** A tick box that can show "some of these" (indeterminate), as the header of a selectable table. */
export function SelCheck({ state, onChange, label, testid, disabled }: { state: PageState | boolean; onChange: () => void; label: string; testid?: string; disabled?: boolean }) {
  const ref = useRef<HTMLInputElement>(null)
  const some = state === 'some'
  useEffect(() => { if (ref.current) ref.current.indeterminate = some }, [some])
  return <input ref={ref} type="checkbox" className="sel-check" checked={state === true || state === 'all'} aria-checked={some ? 'mixed' : undefined} disabled={disabled}
    onChange={onChange} onClick={e => e.stopPropagation()} aria-label={label} data-testid={testid} />
}

/**
 * The bar over a list while rows are ticked: the count, how many ticked rows the filters hide, the deliberate
 * "select all matching" step, Clear, and the actions. shown: the page of rows on screen; matching: every row the
 * filters keep (all pages).
 */
export function SelectBar({ sel, shown, matching, noun = ['record', 'records'], children, testid = 'sel-bar' }: {
  sel: Selection; shown: readonly Row[]; matching: readonly Row[]; noun?: [string, string]; children?: ReactNode; testid?: string }) {
  if (!sel.size) return null
  const { rows, hidden } = actingOn(sel.ids, matching)
  const pageAll = sel.pageState(shown.map(r => r._id)) === 'all'
  const more = pageAll && rows.length < matching.length
  const word = (n: number) => t(n === 1 ? noun[0] : noun[1])
  return (
    <div className="sel-bar" role="region" aria-label={t('Selected rows')} data-testid={testid}>
      <b data-testid={`${testid}-count`}>{tf('{n} selected', { n: rows.length })}</b>
      {hidden > 0 && <span className="muted small" data-testid={`${testid}-hidden`}>{tf('{n} more ticked but hidden by the filters: left alone', { n: hidden })}</span>}
      {more && <button type="button" className="link small" onClick={() => sel.setMany(matching.map(r => r._id), true)} data-testid={`${testid}-all`}>
        {tf('Select all {n} matching {what}', { n: matching.length, what: word(matching.length) })}</button>}
      {!more && rows.length === matching.length && matching.length > shown.length && <span className="muted small" data-testid={`${testid}-all-on`}>{tf('All {n} matching {what} are selected', { n: matching.length, what: word(matching.length) })}</span>}
      <span className="sel-bar-acts">{children}</span>
      <button type="button" className="link small" onClick={sel.clear} data-testid={`${testid}-clear`}><X size={13} aria-hidden /> {t('Clear selection')}</button>
    </div>
  )
}

/** Export the ticked rows (that the filters show) to CSV, with the columns on screen. */
export function exportSelectedCsv(cols: readonly Col[], rows: readonly Row[], title: string) {
  const use = cols.filter(c => !c.noCsv && c.label)
  const head = use.map(c => csvEscape(c.label + (c.type === 'aed' || c.type === 'rate' ? ' (AED)' : ''))).join(',')
  const body = rows.map(r => use.map(c => { const v = cellValue(c, r); return csvEscape(typeof v === 'number' || typeof v === 'string' ? v : '') }).join(','))
  downloadText(`${title.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '')}-selected-${today()}.csv`, [head, ...body].join('\r\n') + '\r\n')
}

/** The bulk actions every list with a selection offers: Export selected and, on the server, Delete selected. */
export function ListBulkActions({ sel, rows, cols, title, del, exportOk }: { sel: Selection; rows: readonly Row[]; cols: readonly Col[]; title: string
  del?: { type: string; nameOf: (r: Row) => string } | null; exportOk: boolean }) {
  const { toast } = useApp()
  const [asking, setAsking] = useState(false)
  return <>
    {exportOk && <Btn size="sm" icon={<Download size={14} />} disabled={!rows.length} onClick={() => { exportSelectedCsv(cols, rows, title); toast('ok', tf('Exported {n} selected rows to CSV.', { n: rows.length })) }} data-testid="sel-export">Export selected</Btn>}
    {del && <Btn size="sm" variant="danger" icon={<Trash2 size={14} />} disabled={!rows.length} onClick={() => setAsking(true)} data-testid="sel-delete">Delete selected</Btn>}
    {asking && del && <BulkDeleteModal type={del.type} rows={rows} nameOf={del.nameOf} onClose={() => setAsking(false)} onDone={ids => sel.setMany(ids, false)} />}
  </>
}

/**
 * Delete the ticked records (BR-65, BR-66). Each is checked first with the same server check as the single Delete: the
 * popup lists those that can go and, separately, those that are kept and why (a posted or used record is never deleted:
 * the reason names the reversal to use instead). Delete then sends only the deletable ones; the server checks each
 * again, deletes each in its own transaction and reports each one. Nothing is deleted until Delete is pressed.
 */
export function BulkDeleteModal({ type, rows, nameOf, onClose, onDone }: { type: string; rows: readonly Row[]; nameOf: (r: Row) => string; onClose: () => void; onDone: (deleted: string[]) => void }) {
  const { serverAct, busy } = useApp()
  const [checks, setChecks] = useState<Map<string, DeleteCheck | string> | null>(null)
  const [result, setResult] = useState<BulkOutcome[] | null>(null)
  useEffect(() => {
    let live = true
    const out = new Map<string, DeleteCheck | string>()
    const ids = rows.map(r => r._id)
    // a few at a time, so a long selection does not flood the server
    const run = async () => {
      for (let i = 0; i < ids.length; i += 6) {
        await Promise.all(ids.slice(i, i + 6).map(id => api<DeleteCheck>('GET', `/records/${encodeURIComponent(type)}/${encodeURIComponent(id)}/dependents`)
          .then(c => { out.set(id, c) }, (e: unknown) => { out.set(id, e instanceof Error ? e.message : String(e)) })))
      }
      if (live) setChecks(out)
    }
    void run()
    return () => { live = false }
  }, [type, rows])
  const can = checks ? rows.filter(r => { const c = checks.get(r._id); return typeof c === 'object' && c.allowed && c.deletable }) : []
  const kept = checks ? rows.filter(r => !can.includes(r)) : []
  const why = (r: Row) => { const c = checks?.get(r._id); if (!c) return ''; if (typeof c === 'string') return c; if (!c.allowed) return t('Your role cannot delete it.'); return c.reason ?? '' }
  const go = async () => {
    const r = await serverAct(() => api<{ results: BulkOutcome[] }>('POST', `/records/${encodeURIComponent(type)}/bulk-delete`, { ids: can.map(x => x._id) }), x => outcomeLine(x.results, 'deleted'))
    if (!r) return
    setResult(r.results)
    onDone(r.results.filter(x => x.ok).map(x => x.id))
  }
  const name = (id: string) => { const r = rows.find(x => x._id === id); return r ? nameOf(r) : id }
  if (result) return <Modal ask title="Delete selected: done" onClose={onClose} actions={<Btn variant="primary" onClick={onClose} data-testid="bulk-del-ok" autoFocus>OK</Btn>}>
    <p data-testid="bulk-del-summary">{outcomeLine(result, 'deleted')}</p>
    <ul className="small sel-results" data-testid="bulk-del-results">{result.map(x => <li key={x.id} className={cx(!x.ok && 'danger')}>{x.name ?? name(x.id)}: {x.ok ? t('deleted') : x.error}</li>)}</ul>
  </Modal>
  return (
    <Modal ask title={checks ? (can.length ? tf('Delete {n} selected?', { n: can.length }) : t('Nothing selected can be deleted')) : t('Checking the selected records…')} onClose={onClose}
      actions={<><Btn variant="primary" onClick={onClose} data-testid="bulk-del-keep" autoFocus>{can.length ? 'Keep them' : 'OK'}</Btn>
        {can.length > 0 && <Btn variant="danger" disabled={busy} onClick={() => void go()} data-testid="bulk-del-yes">{tf('Delete {n}', { n: can.length })}</Btn>}</>}>
      {!checks ? <p className="muted" aria-busy="true">{t('Checking the selected records…')}</p> : <div data-testid="bulk-del-check">
        {can.length > 0 && <><p>{t('Nothing uses these, so they can be deleted. This cannot be undone; the audit trail keeps a note of each.')}</p>
          <ul className="small" data-testid="bulk-del-can">{can.map(r => <li key={r._id}>{nameOf(r)}</li>)}</ul></>}
        {kept.length > 0 && <><p className="small"><b>{tf('{n} will be kept', { n: kept.length })}</b>: {t('they are posted or used by other records. Use the step named for each instead.')}</p>
          <ul className="small" data-testid="bulk-del-kept">{kept.map(r => <li key={r._id}><b>{nameOf(r)}</b>: {why(r)}</li>)}</ul></>}
      </div>}
    </Modal>
  )
}
