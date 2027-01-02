/* Sales Commission Management › Sales Targets: each salesman's target for every month of a year. It is the same target Sales Performance
   and Forecast & Targets show, so it is set once. */
import { useReading } from '../../lib/useReading'
import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Plus, X } from 'lucide-react'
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
import { com, UNITS, type FigureMonth, type OwnFigure } from '../../lib/commission'
import { FigurePop } from './LogicBuilder'
import { aed, n, useRead, waitText } from './parts'

function YearPop({ id, name, months, now, onClose }: { id: string; name: string; months: string[]; now: number[]; onClose: () => void }) {
  const { serverAct, busy } = useApp(), [v, setV] = useState(now.map(String)), [same, setSame] = useState('')
  const jobs = months.map((m, i) => [m, n(v[i])] as const).filter(([, x], i) => x !== now[i]), ok = v.every(x => x === '' || (Number(x) >= 0 && isFinite(Number(x))))
  return <Modal help="sales:commission-targets#Set the targets of a year" title={tf('Targets of {name}', { name })} onClose={onClose} testid="ct-pop" actions={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" disabled={busy || !ok || !jobs.length} onClick={() => void serverAct(async () => { for (const [m, x] of jobs) await salesTargetOnServer(id, m, x); return jobs.length }, tf('Targets of {name} saved.', { name })).then(r => { if (r !== undefined) onClose() })} data-testid="ct-save">Save</Btn></>}>
    <div className="cm-same"><Field label="Same for every month" helpId="commission-same-target"><input inputMode="decimal" value={same} onChange={e => setSame(e.target.value)} data-testid="ct-same" /></Field><Btn disabled={!(Number(same) >= 0) || same === ''} onClick={() => setV(months.map(() => same))} data-testid="ct-fill">Fill all</Btn></div>
    <div className="cm-months">{months.map((m, i) => <label key={m} className="tf"><span>{monthLabel(m)}</span><input inputMode="decimal" value={v[i]} onChange={e => setV(v.map((x, j) => j === i ? e.target.value : x))} data-testid={`ct-${m}`} /></label>)}</div>
    <p>{tf('Total for the year: {amount}', { amount: aed(v.reduce((s, x) => s + n(x), 0)) })}</p></Modal>
}
/* ---------------- figures the company enters itself, for its own commission rules ---------------- */
const unitOf = (f: OwnFigure) => (f.unit === 'percent' ? ' (%)' : f.unit === 'amount' ? ' (AED)' : '')
function FiguresPop({ d, userId, name, onClose, onSaved }: { d: FigureMonth; userId: string; name: string; onClose: () => void; onSaved: () => void }) {
  const { serverAct, busy } = useApp(), now = d.figures.map(f => d.values.find(v => v.figureId === f.id && v.userId === userId)?.value ?? ''), [v, setV] = useState(now), jobs = d.figures.flatMap((f, i) => v[i] !== now[i] ? [{ figureId: f.id, userId, value: v[i]!.trim() }] : []), ok = v.every(x => x.trim() === '' || isFinite(Number(x)))
  return <Modal help="sales:commission-targets#Enter your own figures" title={tf('Figures of {name}, {month}', { name, month: monthLabel(d.month) })} onClose={onClose} testid="cf-values" actions={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" disabled={busy || !ok || !jobs.length} onClick={() => void serverAct(() => com.saveFigures(d.month, jobs), tf('Figures of {name} saved.', { name })).then(r => { if (r) { onSaved(); onClose() } })} data-testid="cf-values-save">Save</Btn></>}>
    <div className="cm-months">{d.figures.map((f, i) => <label key={f.id} className="tf"><span>{f.name}{unitOf(f)}</span><input inputMode="decimal" value={v[i]} onChange={e => setV(v.map((x, j) => j === i ? e.target.value.replace(/,/g, '') : x))} data-testid={`cf-value-${i}`} /></label>)}</div>
    <p className="small muted">{t('Leave a figure empty if there is none. Commission that uses it is worked out again when you save.')}</p></Modal>
}
function OwnFigures() {
  const { serverAct, busy } = useApp(), [month, setMonth] = useState(today().slice(0, 7)), [d, again] = useRead(() => com.figureMonth(month), [month]), [open, setOpen] = useState<string | null>(null), [adding, setAdding] = useState(false), who = d?.people.find(p => p.id === open)
  useReading(d === undefined)
  if (d === null || (d && !d.figures.length && !d.rights.policies)) return null
  return <Section title="Your own figures" actions={<><input type="month" value={month} onChange={e => e.target.value && setMonth(e.target.value)} aria-label={tAttr('Month')} data-testid="cf-month" />{d?.rights.policies && <Btn size="sm" icon={<Plus size={14} />} onClick={() => setAdding(true)} data-testid="cf-new">New figure</Btn>}</>}>
    <p className="small muted">{t('For commission rules of your own: what PROfixs does not know, such as a customer rating.')}</p>
    {!d ? <p className="muted">{t(waitText(d, ''))}</p> : d.figures.length > 0 && <>
      <div data-testid="cf-table"><DataTable cols={[{ key: 'name', label: 'Salesman', sticky: true, card: 'title' }, ...d.figures.map((f, i) => ({ key: f.id, label: `${f.name}${unitOf(f)}`, type: 'num' as const, ...(i === 0 ? { card: 'amount' as const } : {}) }))]} rows={d.people.map(p => ({ _id: p.id, name: p.name, ...Object.fromEntries(d.figures.map(f => { const v = d.values.find(x => x.figureId === f.id && x.userId === p.id); return [f.id, v ? n(v.value) : null] })) }))}
        onRowClick={d.rights.targets ? r => setOpen(String(r._id)) : undefined} rowName={r => String(r.name)} empty="No salesmen yet. Add them in Sales, Salesmen." /></div>
      <div className="chips" data-testid="cf-list">{d.figures.map(f => <span key={f.id} className="chip"><span className="cm-chip-text">{f.name}: {t(UNITS.find(u => u.id === f.unit)!.label)}{f.usedBy.length > 0 && `, ${tf('used by {names}', { names: f.usedBy.join(', ') })}`}</span>{d.rights.policies && !f.usedBy.length && <button type="button" disabled={busy} onClick={() => void serverAct(() => com.removeFigure(f.id), tf('{name} deleted.', { name: f.name })).then(r => { if (r !== undefined) void again() })} aria-label={tf('Delete {name}', { name: f.name })} data-testid={`cf-x-${f.name}`}><X size={13} /></button>}</span>)}</div></>}
    {adding && <FigurePop onClose={() => setAdding(false)} onSaved={() => void again()} />}
    {d && who && <FiguresPop d={d} userId={who.id} name={who.name} onClose={() => setOpen(null)} onSaved={() => void again()} />}
  </Section>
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
    {(edit || can('finance', 'view')) && <OwnFigures />}
    {sel && <YearPop key={`${sel.id}${year}`} id={sel.id} name={sel.name} months={months} now={sel.at} onClose={() => setOpen(null)} />}
  </div>
}
