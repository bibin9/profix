/* Sales Commission Management › Sales Targets: each salesman's target for every month of a year. It is the same target Sales Performance
   and Forecast & Targets show, so it is set once. */
import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useApp } from '../../lib/store'
import { salesTargetOnServer } from '../../lib/server'
import { salesFacts, targetOf } from '../../lib/salesperf'
import { salesmenOf } from '../../lib/trade'
import { fmtAEDShort, monthLabel, today } from '../../lib/util'
import { t, tAttr, tf } from '../../lib/i18n'
import { useOnReportBar, usePageExport } from '../../lib/exportActions'
import { DataTable } from '../../components/DataTable'
import { Btn, Field, Modal, PageHeader, Section } from '../../components/ui'
import { GoalsSection } from '../crm/Goals'
import { aed, n } from './parts'

function YearPop({ id, name, months, now, onClose }: { id: string; name: string; months: string[]; now: number[]; onClose: () => void }) {
  const { serverAct, busy } = useApp(), [v, setV] = useState(now.map(String)), [same, setSame] = useState('')
  const jobs = months.map((m, i) => [m, n(v[i])] as const).filter(([, x], i) => x !== now[i]), ok = v.every(x => x === '' || (Number(x) >= 0 && isFinite(Number(x))))
  return <Modal help="sales:commission-targets#Set the targets of a year" title={tf('Targets of {name}', { name })} onClose={onClose} testid="ct-pop" actions={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" disabled={busy || !ok || !jobs.length} onClick={() => void serverAct(async () => { for (const [m, x] of jobs) await salesTargetOnServer(id, m, x); return jobs.length }, tf('Targets of {name} saved.', { name })).then(r => { if (r !== undefined) onClose() })} data-testid="ct-save">Save</Btn></>}>
    <div className="cm-same"><Field label="Same for every month" helpId="commission-same-target"><input inputMode="decimal" value={same} onChange={e => setSame(e.target.value)} data-testid="ct-same" /></Field><Btn disabled={!(Number(same) >= 0) || same === ''} onClick={() => setV(months.map(() => same))} data-testid="ct-fill">Fill all</Btn></div>
    <div className="cm-months">{months.map((m, i) => <label key={m} className="tf"><span>{monthLabel(m)}</span><input inputMode="decimal" value={v[i]} onChange={e => setV(v.map((x, j) => j === i ? e.target.value : x))} data-testid={`ct-${m}`} /></label>)}</div>
    <p>{tf('Total for the year: {amount}', { amount: aed(v.reduce((s, x) => s + n(x), 0)) })}</p></Modal>
}
export function CommissionTargets() {
  const onBar = useOnReportBar(), { idx, can, prefs } = useApp(), [year, setYear] = useState(Number(today().slice(0, 4))), [open, setOpen] = useState<string | null>(null), edit = can('sales', 'create') && can('sales', 'post'), exportBtn = usePageExport({ allow: can('sales', 'export'), onBar, testid: 'ct-export' })
  const months = useMemo(() => Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`), [year])
  const rows = useMemo(() => { const facts = salesFacts(idx, `${year}-01-01`, `${year}-12-31`, prefs.branch), to = today().slice(0, 7)
    return salesmenOf(idx.data).filter(s => s.active).map(s => { const at = months.map(m => targetOf(idx.data, s.id, m)), sold = facts.filter(f => f.salesmanId === s.id).reduce((x, f) => x + f.net, 0), due = at.reduce((x, v, i) => months[i]! <= to ? x + v : x, 0); return { id: s.id, name: s.name, at, sold, due, total: at.reduce((x, v) => x + v, 0) } }) }, [idx, year, months, prefs.branch])
  const sel = rows.find(r => r.id === open)
  return <div data-testid="ct-page"><PageHeader title="Sales Targets" subtitle={<span className="muted">{t('Net sales before VAT that each salesman should reach. Commission policies read these targets.')}</span>} actions={<><span className="cm-year"><button type="button" className="icon-btn" onClick={() => setYear(year - 1)} aria-label={tAttr('Year before')} data-testid="ct-prev"><ChevronLeft size={17} /></button><b data-testid="ct-year">{year}</b><button type="button" className="icon-btn" onClick={() => setYear(year + 1)} aria-label={tAttr('Year after')} data-testid="ct-next"><ChevronRight size={17} /></button></span>{exportBtn}</>} />
    <Section title="Targets by month"><div data-testid="ct-table"><DataTable cols={[{ key: 'name', label: 'Salesman', sticky: true, card: 'title' }, ...months.map(m => ({ key: m, label: monthLabel(m).slice(0, 3), type: 'num' as const, total: true, title: monthLabel(m), render: (r: Record<string, unknown>) => fmtAEDShort(n(r[m] as number)).replace(/^[A-Z]{3} /, '') })), { key: 'total', label: 'Year', type: 'aed', total: true, card: 'amount' }, { key: 'sold', label: 'Sold so far', type: 'aed', total: true }, { key: 'pct', label: 'Of target to date', type: 'pct' }]}
      rows={rows.map(r => ({ _id: r.id, name: r.name, ...Object.fromEntries(months.map((m, i) => [m, r.at[i]])), total: r.total, sold: r.sold, pct: r.due ? r.sold / r.due : null }))} onRowClick={edit ? r => setOpen(String(r._id)) : undefined} rowName={r => String(r.name)} phoneStack={!edit} empty="No salesmen yet. Add them in Sales, Salesmen." /></div>
      <p className="small muted">{t(edit ? 'Press a salesman to set the twelve months. A month you have not set uses the standing monthly target from the Salesmen list.' : 'A month without a target of its own uses the standing monthly target from the Salesmen list.')}</p></Section>
    <GoalsSection />
    {sel && <YearPop key={`${sel.id}${year}`} id={sel.id} name={sel.name} months={months} now={sel.at} onClose={() => setOpen(null)} />}
  </div>
}
