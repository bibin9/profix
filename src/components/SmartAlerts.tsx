/* Smart alerts (15 Dec, phase 1 of the Zia-style assistant): rule-based checks the server works out from the books for
   the signed-in user's role and branches. No AI and no cost per use. Shown once, on PROfix Assist; the Alerts bell
   points here for the kinds it does not list itself. */
import { getLang, listComma, t, tAttr, tf } from '../lib/i18n'
import { useOnRefresh } from '../lib/useOnRefresh'
import './smart-alerts.css'
import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Banknote, Boxes, Percent, ReceiptText, Wallet, Settings as Cog, ArrowRight, BellRing, FileClock, CalendarClock } from 'lucide-react'
import { useApp, type Route } from '../lib/store'
import { Section, Badge } from './ui'
import { smartAlertsOnServer, takeAlertFocus, type SmartAlert, type SmartAlerts as Data, type AlertArea, type AlertOpen } from '../lib/assistServer'
import { fmtDate, cx } from '../lib/util'

const AREAS: { id: AlertArea; label: string; icon: React.ReactNode }[] = [
  { id: 'money_in', label: 'Money in', icon: <Wallet size={15} /> }, { id: 'money_out', label: 'Money out', icon: <ReceiptText size={15} /> },
  { id: 'stock', label: 'Stock', icon: <Boxes size={15} /> }, { id: 'margin', label: 'Margin', icon: <Percent size={15} /> },
  { id: 'expenses', label: 'Expenses', icon: <AlertTriangle size={15} /> }, { id: 'cash', label: 'Cash', icon: <Banknote size={15} /> },
  { id: 'drafts', label: 'Drafts', icon: <FileClock size={15} /> },
  { id: 'expiry', label: 'Expiry dates', icon: <CalendarClock size={15} /> },
]
const SEV: Record<SmartAlert['severity'], { tone: 'red' | 'amber' | 'blue'; label: string }> = { high: { tone: 'red', label: 'Act now' }, medium: { tone: 'amber', label: 'Soon' }, info: { tone: 'blue', label: 'For information' } }
const aed = (v?: string) => v == null ? '' : 'AED ' + Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function SmartAlerts() {
  const { openDrawer, navigate, allPagesOf, shown, can, prefs } = useApp()
  const [data, setData] = useState<Data | null>(null)
  const [err, setErr] = useState('')
  const [area, setArea] = useState<AlertArea | 'all'>('all')
  const [tick, setTick] = useState(0)
  useOnRefresh(() => setTick(x => x + 1))
  useEffect(() => {
    let live = true
    smartAlertsOnServer(prefs.branch).then(d => { if (live) setData(d) }, e => { if (live) setErr((e as Error).message) })
    return () => { live = false }
  }, [tick, prefs.branch])
  // the bell opens this page on one alert
  useEffect(() => {
    if (!data) return
    const h = takeAlertFocus(); if (!h) return
    if (data.alerts.some(a => a.id === h)) setTimeout(() => { const el = document.getElementById(`ai-alert-${h}`); el?.scrollIntoView({ block: 'center', behavior: 'smooth' }); el?.classList.add('sa-flash') }, 50)
  }, [data])
  // a chip only for an area that has an alert now: a chip that would open an empty list is not offered
  const areas = useMemo(() => AREAS.filter(a => data?.alerts.some(x => x.area === a.id)), [data])
  const list = (data?.alerts ?? []).filter(a => area === 'all' || a.area === area)
  const open = (o: AlertOpen) => o.kind === 'item' ? openDrawer({ kind: 'item', sku: o.sku }) : o.kind === 'party' ? openDrawer({ kind: 'party', type: o.type, id: o.id })
    : o.kind === 'account' ? openDrawer({ kind: 'account', code: o.code }) : o.kind === 'draft' ? openDrawer({ kind: 'posting-draft', id: o.id }) : o.kind === 'quote' ? openDrawer({ kind: 'quote', id: o.id }) : o.kind === 'page' ? navigate({ module: o.module, page: o.page } as Route) : o.kind === 'bill' ? openDrawer({ kind: 'bill', id: o.id }) : openDrawer({ kind: 'invoice', id: o.id })
  const canOpen = (r?: { module: string; page: string }) => !!r && shown(r.module as Route['module']) && allPagesOf(r.module as Route['module']).some(p => p.id === r.page)
  const admin = can('settings', 'create')
  if (data && !data.rules.length) return null
  return (
    <div id="ai-alerts"><Section className="smart-alerts" title={<span><BellRing size={16} aria-hidden /> {t('Smart alerts')} <Badge tone="green">Free · no AI</Badge></span>}
      actions={<span className="sa-actions">
        <button className="btn btn-ghost btn-sm" onClick={() => { setErr(''); setTick(x => x + 1) }} data-testid="sa-refresh" title={tAttr('Check again')}>{t('Check again')}</button>
        {admin && <button className="btn btn-ghost btn-sm" onClick={() => navigate({ module: 'settings', page: 'assist' })} data-testid="sa-settings"><Cog size={14} /> {t('Settings')}</button>}
      </span>}>
      <p className="small muted">{data ? tf('Checked from your books each time you open this page, for your role and branches only (as of {date}). Click a line to open it.', { date: fmtDate(data.asOf) }) : t('Checked from your books each time you open this page, for your role and branches only. Click a line to open it.')}</p>
      {err && <p className="neg small" role="alert">{err}</p>}
      {!data && !err && <p className="small muted" data-testid="sa-loading">{t('Checking…')}</p>}
      {data && areas.length > 1 && <div className="login-chips sa-filter" role="group" aria-label={tAttr('Show alerts for')}>
        <button className={cx('chip-toggle', area === 'all' && 'on')} aria-pressed={area === 'all'} onClick={() => setArea('all')} data-testid="sa-area-all">{tf('All ({n})', { n: data.alerts.length })}</button>
        {areas.map(a => { const n = data.alerts.filter(x => x.area === a.id).length; return (
          <button key={a.id} className={cx('chip-toggle', area === a.id && 'on')} aria-pressed={area === a.id} onClick={() => setArea(a.id)} data-testid={`sa-area-${a.id}`}>{a.icon} {t(a.label)} ({n})</button>) })}
      </div>}
      {data && !list.length && <div className="sa-empty" data-testid="sa-empty"><p><b>{t(area !== 'all' ? 'Nothing needs attention here.' : 'Nothing needs attention.')}</b></p>
        <p className="small muted">{tf('Checked: {list}.', { list: data.rules.filter(r => r.on).map(r => t(r.label)).join(listComma()) || t('no rules are switched on') })}{data.rules.some(r => !r.on) ? ` ${tf('Switched off: {list}.', { list: data.rules.filter(r => !r.on).map(r => t(r.label)).join(listComma()) })}` : ''}</p></div>}
      {!!list.length && <div className="sa-grid" data-testid="sa-list">{list.map(a => (
        <article key={a.id} id={`ai-alert-${a.id}`} className={cx('sa-card', `sa-${a.severity}`)} data-testid={`sa-${a.id}`}>
          <header><span className={`notif-ic nt-${SEV[a.severity].tone}`}>{AREAS.find(x => x.id === a.area)?.icon}</span>
            <div><b>{a.title}</b><Badge tone={SEV[a.severity].tone}>{SEV[a.severity].label}</Badge></div>
            {a.amount != null && a.id !== 'cashFlow' && <span className="sa-amt">{aed(a.amount)}</span>}</header>
          <p className="small">{a.detail}</p>
          <ul>{a.rows.map(r => {
            const body = <><span className="sa-row-t"><span>{r.label}</span><small className="muted">{r.sub}</small></span>{r.amount != null && <span className={cx('sa-row-a', Number(r.amount) < 0 && 'neg')}>{aed(r.amount)}</span>}</>
            return <li key={r.key}>{r.open && (r.open.kind !== 'page' || canOpen(r.open)) ? <button onClick={() => open(r.open!)} data-testid={`sa-row-${a.id}`}>{body}</button> : <div className="sa-row-static">{body}</div>}</li>
          })}</ul>
          {(a.more > 0 || canOpen(a.report)) && <footer>{a.more > 0 && <span className="small muted">{tf(getLang() === 'ar' ? '{n} more [list]' : '{n} more', { n: a.more })}</span>}
            {canOpen(a.report) && <button className="link small" onClick={() => navigate(a.report as Route)} data-testid={`sa-report-${a.id}`}>{t('Open the report')} <ArrowRight size={13} /></button>}</footer>}
        </article>))}</div>}
    </Section></div>
  )
}
