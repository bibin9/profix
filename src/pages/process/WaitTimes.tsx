import { useEffect, useState } from 'react'
import { ChevronDown, Lightbulb, TrendingDown, TrendingUp } from 'lucide-react'
import { Badge, Btn } from '../../components/ui'
import { ApiError } from '../../lib/server'
import { useApp } from '../../lib/store'
import { waitTimesOnServer, type Flow, type Setup, type Template, type WaitApproval, type WaitDoc, type WaitFigure, type WaitStep, type WaitTimes as Times, type WaitTip } from '../../lib/process'
import { changeWords, enough, waitWords } from '../../lib/waitWords'
import { opensWaiting } from '../../lib/openDoc'
import { useOnRefresh } from '../../lib/useOnRefresh'
import { companyWhen } from '../../lib/when'
import { t as tx, tf } from '../../lib/i18n'
import { tipHome } from '../../lib/tipChange'

/* Workflow Studio, where work waits (Phase 3, 23 Dec): one list that says how long documents really wait at each step and at
   each approval, longest first to the eye, what waits now, and what could be changed. Everything comes from recorded times. */

const WHOSE: Record<WaitStep['whose'], { label: string; tone: 'teal' | 'neutral' }> = { team: { label: 'Your team', tone: 'teal' }, customer: { label: 'Customer', tone: 'neutral' }, supplier: { label: 'Supplier', tone: 'neutral' }, terms: { label: 'Payment terms', tone: 'neutral' } }
const PERIODS = [{ days: 30, label: 'Last 30 days' }, { days: 90, label: 'Last 90 days' }, { days: 365, label: 'Last 12 months' }]
const TIP: Record<WaitTip['kind'], { text: string; go: string }> = {
  reminder: { text: '"{name}" usually takes {time}. Set a reminder, so that approvers are told before it gets late.', go: 'Open the rule' },
  limit: { text: '"{name}" usually takes {time}, and all {n} were approved. Perhaps smaller amounts do not need it.', go: 'Open the rule' },
  returned: { text: '{n} of {of} sent for "{name}" were returned or rejected. Ask for the missing details before they are sent.', go: 'Open the step' },
  together: { text: 'Goods wait {time} for their invoice. Delivering and invoicing together takes this wait away.', go: 'Open the setting' },
  old: { text: '{n} waiting at "{name}", the oldest for {time}. Look at these first.', go: 'Show them' },
}

export function WaitTimes({ setup, first, locked, onSetting, onPrepare }: { setup: Setup; first: Flow; /** the flow with changes not saved yet: only its settings can be opened */ locked: Flow | null; onSetting: (flow: Flow, step: string) => void; /** opens the change itself, ready to check */ onPrepare: (t: Template, tip: WaitTip) => void }) {
  const { idx, openDrawer } = useApp()
  const [flow, setFlow] = useState(first), [branchId, setBranch] = useState(''), [period, setPeriod] = useState('90')
  const [got, setGot] = useState<{ key: string; res?: Times; err?: string } | null>(null), [open, setOpen] = useState(''), [turn, setTurn] = useState(0)
  const since = period.startsWith('v:') ? period.slice(2) : '', key = `${flow}|${branchId}|${period}|${turn}`
  useEffect(() => {
    let on = true
    waitTimesOnServer({ flow, branchId, days: since ? 90 : Number(period), since }).then(res => { if (on) setGot({ key, res }) }, e => { if (on) setGot({ key, err: e instanceof ApiError ? e.message : 'The times could not be loaded.' }) })
    return () => { on = false }
  }, [flow, branchId, period, since, key])
  useOnRefresh(() => setTurn(n => n + 1))
  // the last answer stays on the screen, dimmed, while the next one is read
  const res = got?.res?.flow === flow ? got.res : undefined, reading = got?.key !== key
  const pick = (f: Flow) => { setFlow(f); setOpen(''); if (since) setPeriod('90') }
  const most = Math.max(...(res ? [...res.steps, ...res.approvals].map(s => (s.usual ?? 0) / s.day) : []), 0.0001)
  const slowest = res?.steps.find(s => s.id === res.slowest), any = res?.steps.some(s => s.count || s.now.count) || !!res?.approvals.length
  const show = (id: string) => { setOpen(id); setTimeout(() => document.querySelector(`[data-testid="wt-${id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 40) }
  const doc = (d: WaitDoc, day: number) => { const to = opensWaiting(idx.data, d)
    return <li key={d.id}>{to ? <button className="link" onClick={() => openDrawer(to)} data-testid={`wt-doc-${d.no}`}>{d.no}</button> : <b>{d.no}</b>}<span className="wt-party muted" dir="auto">{d.party}</span><span className="wt-time">{waitWords(d.hours, day)}</span></li> }

  return <div className="wt" data-testid="wt" aria-busy={reading}>
    <div className="wt-bar">
      <div className="seg" role="group" aria-label={tx('Flow')}>{setup.catalog.flows.map(f => <button key={f.id} className={flow === f.id ? 'on' : ''} aria-pressed={flow === f.id} onClick={() => pick(f.id)} data-testid={`wt-flow-${f.id}`}>{tx(f.id === 'books' ? 'Accounts' : f.id === 'sales' ? 'Sales' : f.id === 'purchase' ? 'Purchase' : f.id === 'masters' ? 'Masters' : f.id === 'crm' ? 'CRM' : 'Transfers')}</button>)}</div>
      <select value={branchId} onChange={e => setBranch(e.target.value)} aria-label={tx('Branch')} data-testid="wt-branch"><option value="">{tx('All branches')}</option>{setup.branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
      <select value={period} onChange={e => setPeriod(e.target.value)} aria-label={tx('Period')} data-testid="wt-period">
        {PERIODS.map(p => <option key={p.days} value={p.days}>{tx(p.label)}</option>)}
        {!!res?.versions.length && <optgroup label={tx('Since a new version')}>{res.versions.map(v => <option key={v.id} value={`v:${v.id}`}>{tf('Version {n}', { n: v.versionNo })}{v.branch ? `, ${v.branch}` : ''} · {companyWhen(v.publishedAt, { year: false })}</option>)}</optgroup>}
      </select>
    </div>
    {got?.err && !reading ? <p className="ps-problems" role="alert" data-testid="wt-err">{tx(got.err)}</p> : !res ? <p className="muted">{tx('Loading…')}</p> : <div className={reading ? 'wt-old' : undefined}>
      <p className="wt-head" data-testid="wt-head">{slowest ? <>{tx('Your team’s longest wait')}: <b>{tx(slowest.what)}</b>. {tf('Usually {time}.', { time: waitWords(slowest.usual!, slowest.day) })}</>
        : !any ? tx('Nothing to show for this choice yet. Times appear here as documents move on.') : (flow === 'books' || flow === 'masters') ? tx('These entries have no steps between them. Their approvals are below.') : tx('No step of your team stands out in this period.')}</p>

      {res.tips.length > 0 && <section className="wt-tips" data-testid="wt-tips"><h3><Lightbulb size={15} aria-hidden /> {tx('What you could change')}</h3><ul>
        {res.tips.map(x => { const kind = TIP[x.kind], off = x.kind !== 'old' && !!locked && locked !== flow, home = setup.canEdit && !locked ? tipHome(x, setup.templates, flow, branchId) : undefined
          return <li key={`${x.kind}${x.step}${x.name}`} data-testid={`wt-tip-${x.kind}`}><span>{tf(kind.text, { name: tx(x.name), time: waitWords(x.hours, x.day), n: x.count, of: x.of })}{x.limit && <> {tf('From AED {to} instead of {from}, {n} of them would not have waited for it.', { to: x.limit.to.toLocaleString('en-US'), from: x.limit.from.toLocaleString('en-US'), n: x.limit.saved })}</>}</span>
            {home && <Btn size="sm" variant="primary" onClick={() => onPrepare(home, x)} data-testid={`wt-tip-do-${x.kind}`}>{tx('See the change')}</Btn>}
            <Btn size="sm" disabled={off} title={off ? tx('Save or discard your changes first') : undefined} onClick={() => x.kind === 'old' ? show(x.step) : onSetting(flow, x.kind === 'together' ? 'order' : x.step)} data-testid={`wt-tip-go-${x.kind}`}>{tx(kind.go)}</Btn></li> })}</ul></section>}

      {any && res.steps.length > 0 && <section><h3>{tx('Step by step')}</h3><ul className="wt-list">
        {res.steps.map(s => <Row key={s.id} id={s.id} title={tx(s.what)} badge={<Badge tone={WHOSE[s.whose].tone}>{tx(WHOSE[s.whose].label)}</Badge>} f={s} day={s.day} most={most} top={s.id === res.slowest} now={s.now} open={open === s.id} onOpen={() => setOpen(open === s.id ? '' : s.id)}>
          {s.now.count > 0 && <><h4>{tx('Waiting now')}</h4><ul className="wt-docs" data-testid={`wt-now-${s.id}`}>{s.now.docs.map(d => doc(d, s.day))}</ul>
            {s.now.count > s.now.docs.length + s.now.hidden && <p className="small muted">{tf('The {n} that wait longest are shown.', { n: s.now.docs.length })}</p>}
            {s.now.hidden > 0 && <p className="small muted" data-testid={`wt-hidden-${s.id}`}>{tf('{n} more you cannot open.', { n: s.now.hidden })}</p>}</>}
          {s.slow.length > 0 && <><h4>{tx('The slowest in this period')}</h4><ul className="wt-docs" data-testid={`wt-slow-${s.id}`}>{s.slow.map(d => doc(d, s.day))}</ul></>}
        </Row>)}</ul></section>}

      {(res.approvals.length > 0 || (flow === 'books' || flow === 'masters')) && <section><h3>{tx('Approvals')}</h3>{!res.approvals.length ? <p className="muted">{tx('No approvals in this period.')}</p> : <ul className="wt-list">
        {res.approvals.map(a => <Row key={a.ruleId} id={a.ruleId} title={<span dir="auto">{a.name}</span>} badge={<Badge tone="neutral">{tx(a.doc)}</Badge>} f={a} day={a.day} most={most} now={a.now} open={open === a.ruleId} onOpen={() => setOpen(open === a.ruleId ? '' : a.ruleId)}><Decided a={a} /></Row>)}</ul>}</section>}
      <p className="small muted wt-foot" data-testid="wt-foot">{tx('Counted from when each step was recorded in PROfixs. "Usually" is the middle value: half are faster, half are slower.')} {res.working ? tx('Your team’s time counts working hours only.') : tx('Every hour counts, also nights and days off. Set working hours to leave them out.')}</p>
    </div>}
  </div>
}

function Decided({ a }: { a: WaitApproval }) {
  return <>{a.count > 0 && <p className="small" data-testid={`wt-got-${a.ruleId}`}>{tf('{a} approved, {b} sent back, {c} rejected.', { a: a.approved, b: a.sentBack, c: a.rejected })}</p>}
    {a.people.length > 0 && <><h4>{tx('Usual time of each approver, once it reached them')}</h4><ul className="wt-docs">{a.people.map(p => <li key={p.name}><b dir="auto">{p.name}</b><span className="wt-party muted">{p.count === 1 ? tx('1 decision') : tf('{n} decisions', { n: p.count })}</span><span className="wt-time">{waitWords(p.usual, a.day)}</span></li>)}</ul></>}</>
}

/** One wait: what it is, its bar, the usual time, the change, and what waits now. A click shows the documents. */
function Row({ id, title, badge, f, day, most, top, now, open, onOpen, children }: { id: string; title: React.ReactNode; badge: React.ReactNode; f: WaitFigure & { before: WaitFigure }; day: number; most: number; top?: boolean; now: { count: number; oldest: number | null }; open: boolean; onOpen: () => void; children: React.ReactNode }) {
  const change = changeWords(f, f.before, day), none = !f.count && !now.count
  return <li className={`wt-row${top ? ' top' : ''}`} data-testid={`wt-${id}`}>
    <button className="wt-main" aria-expanded={open} disabled={none} onClick={onOpen} data-testid={`wt-open-${id}`}>
      <span className="wt-line"><b>{title}</b>{badge}{!none && <ChevronDown size={16} aria-hidden className={open ? 'up' : undefined} />}</span>
      {f.usual !== null && <span className="wt-track" aria-hidden><span style={{ width: `${Math.max(2, f.usual / day / most * 100)}%` }} /></span>}
      <span className="wt-line wt-facts">
        <span data-testid={`wt-usual-${id}`}>{f.usual === null ? <span className="muted">{tx('None finished in this period')}</span> : <><b>{tf('Usually {time}', { time: waitWords(f.usual, day) })}</b> <span className="muted">· {f.count === 1 ? tx('1 document') : tf('{n} documents', { n: f.count })}{enough(f) ? '' : ` (${tx('few')})`}</span></>}</span>
        {change && <span className={`wt-change ${change.way}`} data-testid={`wt-change-${id}`}>{change.way === 'faster' ? <TrendingDown size={14} aria-hidden /> : change.way === 'slower' ? <TrendingUp size={14} aria-hidden /> : null} {change.text}</span>}
        {now.count > 0 && <span className="wt-now" data-testid={`wt-waiting-${id}`}>{tf('{n} waiting now, the oldest {time}', { n: now.count, time: waitWords(now.oldest!, day) })}</span>}
      </span>
    </button>
    {open && <div className="wt-more" data-testid={`wt-more-${id}`}>{children}</div>}
  </li>
}
