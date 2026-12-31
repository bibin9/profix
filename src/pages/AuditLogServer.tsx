import { FiltersBtn, ReportFilters } from '../components/ReportFilters'
import { DateSlicer } from '../components/DateSlicer'
import { useOnRefresh } from '../lib/useOnRefresh'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { RefreshCw, X } from 'lucide-react'
import { useApp } from '../lib/store'
import { actionLabel, auditDetail, auditTarget, entityLabel, type AuditEntry, type AuditPage } from '../lib/auditLog'
import { api } from '../lib/server'
import { DataTable, type Row } from '../components/DataTable'
import { PageHeader, EmptyState } from '../components/ui'
import { Pager } from '../components/Pager'
import { RefreshButton } from '../components/ListTools'
import { usePageExport, useOnReportBar } from '../lib/exportActions'
import { downloadText } from '../lib/util'
import { companyWhen } from '../lib/when'
import { t, tCount, tf } from '../lib/i18n'

/* Report step 1 (20 Dec): on the server the Audit Log reads the trail the server keeps (GET /api/audit/log). It was
   reading the offline demo's list, which the server never fills, so it always said "No activity yet". The trail
   itself is unchanged: written with every change and sign-in, append-only in the database. */

const PAGE = 50
/** All rows: the server gives 500 at a time, up to 5,000 entries on one page (narrow the dates for more). */
const MOST = 5000
async function everything(query: (limit: number, offset: number) => Promise<AuditPage>, live: () => boolean): Promise<AuditPage> {
  const first = await query(500, 0), rows = new Map(first.rows.map(r => [r.id, r]))
  for (let at = 500; at < Math.min(first.total, MOST) && live(); at += 500) for (const r of (await query(500, at)).rows) rows.set(r.id, r)
  return { ...first, rows: [...rows.values()] }
}
/** The Audit Log on the server: who did what and when, in which role, a page at a time, with filters. */
export function ServerAuditLog() {
  const onBar = useOnReportBar()
  const { idx, openDrawer, toast } = useApp()
  const [f, setF] = useState({ from: '', to: '', userId: '', entity: '', action: '', q: '' })
  const [q, setQ] = useState('')
  const [size, setSize] = useState(PAGE)
  const [page, setPage] = useState(0)
  const [data, setData] = useState<AuditPage | null>(null)
  const [err, setErr] = useState('')
  // 22 Dec: until the first page arrives the screen says it is loading; it said "0 entries" and "No activity yet"
  const [busy, setBusy] = useState(true)
  const [tick, setTick] = useState(0)
  useOnRefresh(() => setTick(n => n + 1))
  // the search box waits until typing pauses, so each key does not ask the server
  useEffect(() => { if (f.q === q.trim()) return; const h = setTimeout(() => { setF(x => (x.q === q.trim() ? x : { ...x, q: q.trim() })); setPage(0) }, 300); return () => clearTimeout(h) }, [q, f.q])
  const query = useCallback((limit: number, offset: number) => {
    const p = new URLSearchParams()
    for (const [k, v] of Object.entries(f)) if (v) p.set(k, v)
    p.set('limit', String(limit)); p.set('offset', String(offset))
    return api<AuditPage>('GET', `/audit/log?${p.toString()}`)
  }, [f])
  useEffect(() => {
    let live = true
    setBusy(true)
    const got = size ? query(size, page * size) : everything(query, () => live)
    got.then(r => { if (live) { setData(r); setErr(''); setBusy(false) } }, (e: Error) => { if (live) { setErr(e.message); setBusy(false) } })
    return () => { live = false }
  }, [query, size, page, tick])
  const set = (k: keyof typeof f, v: string) => { setF(x => ({ ...x, [k]: v })); setPage(0) }
  const filtered = Object.entries(f).some(([, v]) => v)
  const clear = () => { setF({ from: '', to: '', userId: '', entity: '', action: '', q: '' }); setQ(''); setPage(0) }

  const rows: Row[] = useMemo(() => (data?.rows ?? []).map(e => ({
    _id: e.id, at: companyWhen(e.at, { year: true }), user: e.userName ?? t('System'), role: e.roleName ?? '', entity: t(entityLabel(e.entity)),
    ref: e.ref ?? e.entityId, action: t(actionLabel(e.action)), detail: auditDetail(e), _e: e as unknown as Row[string],
  })), [data])
  const openRow = (r: Row) => { const s = auditTarget(r._e as unknown as AuditEntry); if (s) openDrawer(s) }
  const csv = async () => {
    try {
      const all = await everything(query, () => true)
      downloadText('audit-log.csv', ['When,User,Role,Record type,Reference,Action,Detail', ...all.rows.map(e => [companyWhen(e.at, { year: true }), e.userName ?? 'System', e.roleName ?? '', entityLabel(e.entity), e.ref ?? e.entityId, actionLabel(e.action), auditDetail(e)]
        .map(v => `"${String(v).replace(/"/g, '""').replace(/^[=+\-@]/, m => `'${m}`)}"`).join(','))].join('\n'), 'text/csv')
      if (all.total > all.rows.length) toast('ok', tf('Exported the newest {n} entries. Narrow the dates for older ones.', { n: all.rows.length }))
    } catch (e) { toast('err', (e as Error).message) }
  }
  const exportBtn = usePageExport({ own: { csv: () => { void csv() } }, allow: true, onBar, testid: 'audit-export' })
  const total = data?.total ?? 0
  return (
    <div>
      <PageHeader title="Audit Log" subtitle={<span className="muted">{t('Who did what and when, with the role they acted in. Each document also shows its own history.')}</span>}
        actions={<>{exportBtn}<RefreshButton testid="audit-refresh" /></>} />
      <ReportFilters testid="audit-bar"><div className="toolbar slim audit-filters" data-testid="audit-filters">
        <label className="tf"><span>{t('From')}</span><input type="date" value={f.from} max={f.to || undefined} onChange={e => set('from', e.target.value)} data-testid="audit-from" /></label>
        <label className="tf"><span>{t('To')}</span><input type="date" value={f.to} min={f.from || undefined} onChange={e => set('to', e.target.value)} data-testid="audit-to" /></label>
        <DateSlicer from={f.from} to={f.to} onChange={(a, b) => { setF(x => ({ ...x, from: a, to: b })); setPage(0) }} /><FiltersBtn />
        <label className="tf"><span>{t('User')}</span><select value={f.userId} onChange={e => set('userId', e.target.value)} data-testid="audit-user"><option value="">{t('Everyone')}</option>{idx.data.users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
        <label className="tf"><span>{t('Record type')}</span><select value={f.entity} onChange={e => set('entity', e.target.value)} data-testid="audit-entity"><option value="">{t('All')}</option>{(data?.entities ?? []).map(x => <option key={x} value={x}>{t(entityLabel(x))}</option>)}</select></label>
        <label className="tf"><span>{t('Action')}</span><select value={f.action} onChange={e => set('action', e.target.value)} data-testid="audit-action"><option value="">{t('All')}</option>{(data?.actions ?? []).map(x => <option key={x} value={x}>{t(actionLabel(x))}</option>)}</select></label>
        <label className="tf"><span>{t('Search')}</span><input type="search" value={q} maxLength={100} placeholder={t('Document number or name')} onChange={e => setQ(e.target.value)} data-testid="audit-search" /></label>
        {filtered && <button type="button" className="btn btn-ghost btn-sm" onClick={clear} data-testid="audit-clear"><X size={14} />{t('Clear filters')}</button>}
        <span className="chips-count" data-testid="audit-count">{busy ? t('Loading…') : data ? tCount(total, 'entry', 'entries') : ''}</span>
      </div></ReportFilters>
      {err && <div className="notice notice-red" role="alert" data-testid="audit-error">{err}</div>}
      {!data && busy ? <div className="card pad audit-loading" role="status" aria-busy="true" data-testid="audit-loading"><RefreshCw size={16} aria-hidden /> {t('Loading the audit log…')}</div> : data && <div className="card table-card" aria-busy={busy || undefined}><DataTable rows={rows} onRowClick={openRow} totalsOf={rows} caption="Audit Log"
        empty={<EmptyState title={filtered ? t('No entries match these filters') : t('No activity yet')}>{filtered ? t('Clear a filter or widen the dates.') : t('Sign-ins and every change to documents, masters and settings appear here.')}</EmptyState>}
        cols={[{ key: 'at', label: 'When', card: 'amount', noSort: true }, { key: 'user', label: 'User', card: 'party', noSort: true }, { key: 'role', label: 'Role', noSort: true }, { key: 'entity', label: 'Record type', noSort: true }, { key: 'ref', label: 'Reference', card: 'title', noSort: true, render: r => auditTarget(r._e as unknown as AuditEntry) ? <span className="link" data-testid="audit-open">{String(r.ref)}</span> : String(r.ref) },
          { key: 'action', label: 'Action', card: 'status', noSort: true }, { key: 'detail', label: 'Detail', wrap: true, noSort: true }]} />
        {!size && !busy && total > rows.length && <p className="muted small" style={{ padding: '8px 16px' }} role="note" data-testid="audit-most">{tf('The newest {n} entries are shown. Narrow the dates for older ones.', { n: rows.length })}</p>}
        {total > PAGE && <Pager total={total} size={size} page={page} setSize={n => { setSize(n); setPage(0) }} setPage={setPage} label="Audit Log" />}
      </div>}
    </div>
  )
}
