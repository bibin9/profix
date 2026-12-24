/* The activities on a calendar: a month, a week or one day. A day is clicked to book something on it, an activity to open
 * it, and an open one is dragged to another day or hour. On a phone the month shows how many there are, and a tap opens the day. */
import { useMemo, useState, type DragEvent } from 'react'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { activityBucket, relatedLabel, type Activity } from '../lib/crm'
import { typeIcon } from '../drawers/Crm'
import { addMonths, monthDays, weekday, weekStart } from '../lib/calendar'
import { getLang, t, tCount } from '../lib/i18n'
import { useApp } from '../lib/store'
import { addDays, cx, fmtDate, fmtRange, monthName, today } from '../lib/util'
import { Btn } from './ui'

export type CalSpan = 'month' | 'week' | 'day'
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const byTime = (a: Activity, b: Activity) => (a.time ?? '').localeCompare(b.time ?? '') || a.no.localeCompare(b.no)

export function CrmCalendar({ list, canEdit, onNew, onOpen, onMove }: {
  list: Activity[]; canEdit: boolean; onNew: (due: string, time?: string) => void; onOpen: (a: Activity) => void
  /** dropped on another day; an hour only when it was dropped on one */ onMove: (a: Activity, due: string, time?: string) => void
}) {
  const { idx } = useApp()
  const [span, setSpan] = useState<CalSpan>('month')
  const [at, setAt] = useState(today())
  const [over, setOver] = useState('')
  const byDay = useMemo(() => {
    const m = new Map<string, Activity[]>()
    for (const a of list) if (a.status !== 'Cancelled') { const day = a.status === 'Done' ? a.doneOn ?? a.due : a.due, g = m.get(day); if (g) g.push(a); else m.set(day, [a]) }
    return m
  }, [list])
  const on = (day: string) => [...(byDay.get(day) ?? [])].sort(byTime)
  const step = (n: number) => setAt(span === 'month' ? addMonths(at, n) : addDays(at, span === 'week' ? 7 * n : n))
  const week = Array.from({ length: 7 }, (_, i) => addDays(weekStart(at), i))
  const [y, m] = at.split('-')
  const title = span === 'month' ? `${monthName(Number(m) - 1)} ${y}` : span === 'week' ? fmtRange(week[0], week[6]) : `${t(DAYS[weekday(at)])} ${fmtDate(at)}`
  const drop = (day: string, time?: string) => (canEdit ? {
    onDragOver: (e: DragEvent) => { e.preventDefault(); setOver(day + (time ?? '')) },
    onDragLeave: () => setOver(''),
    onDrop: (e: DragEvent) => {
      e.preventDefault(); setOver('')
      const a = list.find(x => x.id === e.dataTransfer.getData('text/plain'))
      if (a && a.status === 'Open' && (a.due !== day || (time !== undefined && a.time !== time))) onMove(a, day, time)
    },
  } : {})
  const chip = (a: Activity, full = false) => {
    const label = `${a.time ? `${a.time} ` : ''}${a.subject}`
    return <button key={a.id} type="button" draggable={canEdit && a.status === 'Open'} onDragStart={e => { e.dataTransfer.setData('text/plain', a.id); e.dataTransfer.effectAllowed = 'move' }}
      className={cx('cal-chip', `cal-${activityBucket(a).toLowerCase()}`)} title={`${label} · ${relatedLabel(idx.data, a.related)} · ${a.owner}`} onClick={() => onOpen(a)} data-testid={`cal-${a.no}`}>
      {typeIcon(a.type)}<span className="cal-text"><bdi>{label}</bdi>{full && <span className="muted small"> · {relatedLabel(idx.data, a.related)} · {a.owner}</span>}</span></button>
  }
  const add = (day: string, time?: string) => canEdit && <button type="button" className="cal-add" aria-label={`${t('New activity on')} ${fmtDate(day)}${time ? ` ${time}` : ''}`} title={t('New activity')} onClick={() => onNew(day, time)} data-testid={`cal-add-${day}${time ? `-${time.slice(0, 2)}` : ''}`}><Plus size={13} /></button>
  const openDay = (day: string) => { setAt(day); setSpan('day') }
  const cell = (day: string, max: number) => {
    const xs = on(day)
    return <div key={day} className={cx('cal-cell', day === today() && 'cal-today', span === 'month' && day.slice(0, 7) !== at.slice(0, 7) && 'cal-out', over === day && 'cal-over')} data-testid={`cal-day-${day}`} {...drop(day)}>
      <div className="cal-head"><button type="button" className="cal-num" onClick={() => openDay(day)} aria-label={`${fmtDate(day)}, ${tCount(xs.length, 'activity', 'activities')}`}>{span === 'week' && <span className="cal-dow-in">{t(DAYS[weekday(day)])} </span>}{Number(day.slice(8))}{xs.length > 0 && <span className="cal-count">{xs.length}</span>}</button>{add(day)}</div>
      <div className="cal-chips">{xs.slice(0, max).map(a => chip(a))}{xs.length > max && <button type="button" className="link small" onClick={() => openDay(day)}>{`+${xs.length - max} ${t('more')}`}</button>}</div>
    </div>
  }
  const dayList = on(at), hours = dayList.filter(a => a.time).map(a => Number(a.time!.slice(0, 2)))
  const from = Math.min(8, ...hours), to = Math.max(18, ...hours)
  const [Back, On] = getLang() === 'ar' ? [ChevronRight, ChevronLeft] : [ChevronLeft, ChevronRight]
  return <div className="card pad cal" data-testid="act-calendar">
    <div className="cal-bar">
      <div className="cal-nav"><Btn size="sm" onClick={() => setAt(today())} data-testid="cal-now">Today</Btn>
        <button type="button" className="icon-btn" aria-label={t('Earlier')} onClick={() => step(-1)} data-testid="cal-prev"><Back size={18} /></button>
        <button type="button" className="icon-btn" aria-label={t('Later')} onClick={() => step(1)} data-testid="cal-next"><On size={18} /></button>
        <b data-testid="cal-title">{title}</b></div>
      <div className="seg" role="tablist">{(['month', 'week', 'day'] as const).map(s => <button key={s} role="tab" aria-selected={span === s} className={span === s ? 'on' : ''} onClick={() => setSpan(s)} data-testid={`cal-span-${s}`}>{s === 'month' ? 'Month' : s === 'week' ? 'Week' : 'Day'}</button>)}</div>
    </div>
    {span === 'month' && <div className="cal-grid cal-month">{DAYS.map(d => <div key={d} className="cal-dow"><span className="cal-dow-full">{t(d)}</span><span className="cal-dow-short" aria-hidden>{getLang() === 'ar' ? t(d).replace(/^ال/, '').slice(0, 1) : d.slice(0, 3)}</span></div>)}{monthDays(at).map(d => cell(d, 3))}</div>}
    {span === 'week' && <div className="cal-grid cal-week">{week.map(d => cell(d, 50))}</div>}
    {span === 'day' && <div className="cal-hours">
      <div className={cx('cal-hour', over === at && 'cal-over')} {...drop(at)}><span className="cal-h">{t('Any time')}</span><div className="cal-chips">{dayList.filter(a => !a.time).map(a => chip(a, true))}</div>{add(at)}</div>
      {Array.from({ length: to - from + 1 }, (_, i) => `${String(from + i).padStart(2, '0')}:00`).map(h => <div key={h} className={cx('cal-hour', over === at + h && 'cal-over')} data-testid={`cal-hour-${h.slice(0, 2)}`} {...drop(at, h)}>
        <span className="cal-h">{h}</span><div className="cal-chips">{dayList.filter(a => a.time?.slice(0, 2) === h.slice(0, 2)).map(a => chip(a, true))}</div>{add(at, h)}</div>)}
    </div>}
  </div>
}
