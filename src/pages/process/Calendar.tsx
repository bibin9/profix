import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { useApp } from '../../lib/store'
import { ApiError } from '../../lib/server'
import { Btn, Section } from '../../components/ui'
import { companyDay } from '../../lib/when'
import { t as tx, tf } from '../../lib/i18n'
import { saveCalendarOnServer, type DayHours, type Holiday, type Setup } from '../../lib/process'

/* Workflow Studio › Working hours (23 Dec): which hours count towards a reminder or a late approval. One set for the
   company, a branch can keep its own, and holidays for every branch or for one. Off until the company switches it on. */

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
/** The week as it is read here: Monday first. */
const WEEK = [1, 2, 3, 4, 5, 6, 0]
const TIMES = Array.from({ length: 49 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`)
const USUAL = { from: '09:00', to: '18:00' }
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

function Week({ hours, ro, id, onChange }: { hours: DayHours[]; ro: boolean; id: string; onChange: (h: DayHours[]) => void }) {
  const put = (i: number, d: DayHours) => onChange(hours.map((x, j) => j === i ? d : x))
  // a day switched on takes the hours of the first working day, so a usual week is quick to set
  const usual = WEEK.map(i => hours[i]).find(Boolean) ?? USUAL
  const time = (i: number, k: 'from' | 'to') => { const d = hours[i]!, list = [...new Set([...TIMES, d[k]])].sort().filter(t => k === 'from' ? t < '24:00' : t > d.from)
    return <select value={d[k]} disabled={ro} aria-label={tf(k === 'from' ? '{day} starts at' : '{day} ends at', { day: tx(DAYS[i]!) })} onChange={e => put(i, k === 'from' && e.target.value >= d.to ? { from: e.target.value, to: list.concat('24:00').find(t => t > e.target.value)! } : { ...d, [k]: e.target.value })} data-testid={`${id}-${k}-${i}`}>{list.map(t => <option key={t} value={t}>{t}</option>)}</select> }
  return <ul className="ps-week" data-testid={id}>{WEEK.map(i => <li key={i}>
    <label className="ps-check"><input type="checkbox" checked={!!hours[i]} disabled={ro} onChange={() => put(i, hours[i] ? null : { ...usual })} data-testid={`${id}-on-${i}`} /> {tx(DAYS[i]!)}</label>
    {hours[i] ? <span className="ps-week-time">{time(i, 'from')} <span aria-hidden>–</span> {time(i, 'to')}</span> : <span className="small muted">{tx('Day off')}</span>}</li>)}</ul>
}

export function CalendarBody({ setup, onSaved }: { setup: Setup; onSaved: () => Promise<unknown> }) {
  const { toast } = useApp()
  const ro = !setup.canEdit, today = companyDay(new Date())
  const [f, setF] = useState(setup.calendar)
  const [busy, setBusy] = useState(false)
  const [old, setOld] = useState(false)
  const dirty = !same(f, setup.calendar)
  const setHoliday = (i: number, patch: Partial<Holiday>) => setF({ ...f, holidays: f.holidays.map((h, j) => j === i ? { ...h, ...patch } : h) })
  const past = f.holidays.filter(h => h.id && h.to && h.to < today).length
  const problems = [
    ...[{ name: tx('the company'), hours: f.hours }, ...f.branches.map(b => ({ name: setup.branches.find(x => x.id === b.branchId)?.name ?? '', hours: b.hours }))].filter(x => !x.hours.some(Boolean)).map(x => tf('Choose at least one working day for {name}.', { name: x.name })),
    ...(f.holidays.some(h => !h.name.trim() || !h.from || !h.to) ? [tx('Give every holiday a name and its dates.')] : []),
    ...f.holidays.filter(h => h.from && h.to && h.to < h.from).map(h => tf('{name}: the last day is before the first day.', { name: h.name || tx('Holiday') })),
  ]
  const save = async () => {
    setBusy(true)
    try { await saveCalendarOnServer({ ...f, holidays: f.holidays.map(h => ({ ...h, name: h.name.trim() })) }); toast('ok', tx('Working hours saved. They count from now on, for approvals already waiting too.')); await onSaved() } catch (e) { toast('err', e instanceof ApiError ? e.message : (e as Error).message) } finally { setBusy(false) }
  }
  return <>
    <p className="small muted">{tx('An approval rule can send a reminder and escalate after a number of hours. Here you say which hours count.')}</p>
    <label className="ps-check ps-cal-on"><input type="checkbox" checked={f.active} disabled={ro} onChange={e => setF({ ...f, active: e.target.checked })} data-testid="ps-cal-active" /> <b>{tx('Count only working hours')}</b></label>
    <p className="small muted" data-testid="ps-cal-note">{f.active ? tx('24 hours in a rule now means 24 working hours, often two or three days. Check the hours in your rules.') : tx('Every hour of every day is counted, nights and holidays too.')}</p>
    {f.active && <>
      <Section title={tx('Working days and hours')}><Week hours={f.hours} ro={ro} id="ps-cal-week" onChange={hours => setF({ ...f, hours })} /></Section>
      {setup.branches.length > 1 && <Section title={tx('Branches with other hours')}><ul className="ps-list">{setup.branches.map(b => { const own = f.branches.find(x => x.branchId === b.id); return <li key={b.id} className="ps-cal-branch">
        <div><label className="ps-check"><input type="checkbox" checked={!!own} disabled={ro} onChange={() => setF({ ...f, branches: own ? f.branches.filter(x => x !== own) : [...f.branches, { branchId: b.id, hours: f.hours }] })} data-testid={`ps-cal-own-${b.code}`} /> {b.name} <span className="muted small">({own ? tx('its own hours') : tx('the same as the company')})</span></label>
          {own && <Week hours={own.hours} ro={ro} id={`ps-cal-${b.code}`} onChange={hours => setF({ ...f, branches: f.branches.map(x => x.branchId === b.id ? { ...x, hours } : x) })} />}</div></li> })}</ul></Section>}
      <Section title={tx('Holidays')} actions={!ro && <Btn size="sm" icon={<Plus size={14} />} onClick={() => setF({ ...f, holidays: [...f.holidays, { name: '', from: '', to: '', branchId: null }] })} data-testid="ps-cal-add">{tx('Add holiday')}</Btn>}>
        {!f.holidays.length && <p className="small muted" data-testid="ps-cal-none">{tx('No holidays yet. Add the public holidays of the year, such as Eid and National Day.')}</p>}
        {past > 0 && <p className="small"><button type="button" className="link" onClick={() => setOld(!old)} data-testid="ps-cal-past">{old ? tx('Hide past holidays') : tf('Show past holidays ({n})', { n: past })}</button></p>}
        <ul className="ps-list" data-testid="ps-cal-holidays">{f.holidays.map((h, i) => !old && h.id && h.to && h.to < today ? null : <li key={h.id ?? `new-${i}`} className="ps-holiday" data-testid={`ps-cal-hol-${i}`}>
          <input value={h.name} disabled={ro} maxLength={80} placeholder={tx('Name, e.g. Eid Al Fitr')} aria-label={tx('Holiday name')} onChange={e => setHoliday(i, { name: e.target.value })} data-testid={`ps-cal-name-${i}`} />
          <span className="ps-holiday-days"><input type="date" value={h.from} disabled={ro} aria-label={tx('First day')} title={tx('First day')} onChange={e => setHoliday(i, { from: e.target.value, ...(!h.to || h.to < e.target.value ? { to: e.target.value } : {}) })} data-testid={`ps-cal-from-${i}`} /> <span aria-hidden>–</span> <input type="date" value={h.to} min={h.from || undefined} disabled={ro} aria-label={tx('Last day')} title={tx('Last day')} onChange={e => setHoliday(i, { to: e.target.value })} data-testid={`ps-cal-to-${i}`} /></span>
          <select value={h.branchId ?? ''} disabled={ro} aria-label={tx('Branch')} onChange={e => setHoliday(i, { branchId: e.target.value || null })} data-testid={`ps-cal-branch-${i}`}><option value="">{tx('Every branch')}</option>{setup.branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
          {!ro && <button type="button" className="btn btn-ghost" aria-label={tf('Remove {name}', { name: h.name || tx('Holiday') })} onClick={() => setF({ ...f, holidays: f.holidays.filter((_, j) => j !== i) })} data-testid={`ps-cal-del-${i}`}><Trash2 size={15} /></button>}</li>)}</ul>
      </Section></>}
    {dirty && problems.length > 0 && <ul className="small ps-problems" data-testid="ps-cal-problems">{problems.map(x => <li key={x}>{x}</li>)}</ul>}
    {!ro && <div className="inline-form ps-people-save"><Btn variant="primary" disabled={busy || !dirty || problems.length > 0} onClick={() => void save()} data-testid="ps-cal-save">{tx('Save working hours')}</Btn>{dirty && <Btn variant="ghost" onClick={() => setF(setup.calendar)}>{tx('Undo changes')}</Btn>}</div>}
  </>
}
