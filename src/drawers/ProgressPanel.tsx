import { useEffect, useState, type ReactNode } from 'react'
import { AlertTriangle, Ban, Check, Circle, CircleDot, Clock, Minus, Route, ShieldCheck } from 'lucide-react'
import { useApp, type DrawerSpec } from '../lib/store'
import { SidePanel } from '../components/SidePanel'
import { Badge, DocFacts, DocHead, type Fact, type Step } from '../components/ui'
import { progressOnServer, type DocPath, type PathApproval, type PathDoc, type PathDocType, type PathLevel, type PathStep } from '../lib/process'
import { t, tf, tStatus } from '../lib/i18n'
import { companyWhen } from '../lib/when'
import { billStatus } from '../lib/accounting'
import { invoiceStatus } from '../lib/selling'
import { poStatusOf } from '../lib/docFacts'
import { cx, fmtDate, fmtQty, today } from '../lib/util'
import type { Data } from '../lib/types'
import { opens } from '../lib/openDoc'

/*
 * Workflow Studio, live path (23 Dec): from any document of a sale, a purchase or a stock transfer, where it stands in its
 * process. Each step says what is done, by whom and when; what waits for approval and with whom; and what comes next and
 * who can do it. The server works it out from the setup the document started with. The panel only shows it.
 */
export interface ProgressOf { type: PathDocType; id: string }

const STATE: Record<PathStep['state'], { label: string; tone: 'green' | 'blue' | 'amber' | 'neutral' | 'red'; icon: typeof Check }> = {
  done: { label: 'Done', tone: 'green', icon: Check }, part: { label: 'Partly done', tone: 'amber', icon: CircleDot }, now: { label: 'Next step', tone: 'blue', icon: CircleDot }, waiting: { label: 'Waiting for approval', tone: 'amber', icon: Clock },
  later: { label: 'Later', tone: 'neutral', icon: Circle }, passed: { label: 'Not used', tone: 'neutral', icon: Minus }, off: { label: 'Switched off', tone: 'neutral', icon: Minus }, not_needed: { label: 'Not needed', tone: 'neutral', icon: Minus }, stopped: { label: 'Stopped', tone: 'red', icon: Ban },
}
const LEFT = { deliver: '{n} units still to deliver', invoice: '{n} units still to invoice', receive: '{n} units still to receive', bill: '{n} units still to bill' } as const
const DECIDED: Record<string, string> = { approved: 'Approved by {who}', rejected: 'Rejected by {who}', sent_back: 'Sent back by {who}' }
const ASKED: Record<string, string> = { pending: 'Waiting for approval', approved: 'Approved', rejected: 'Rejected', sent_back: 'Sent back' }
const when = (at: string) => companyWhen(at, { year: false })
const list = (xs: string[]) => xs.join(', ')
const NAMED: Record<string, string> = { dispatch: 'Dispatched', receive: 'Received', ready: 'Ready to send', submitting: 'Draft' }
const statusOf = (s: string) => { const x = NAMED[s] ?? s.replace(/_/g, ' '); return tStatus(x.charAt(0).toUpperCase() + x.slice(1)) }

/** The state in the same words as the document's own heading, where the books on the screen have it. */
function stateOf(d: Data, x: PathDoc): string {
  if (x.type === 'sales_order') return d.salesOrders.find(o => o.id === x.id)?.status ?? x.status
  if (x.type === 'purchase_order') { const po = d.pos.find(o => o.id === x.id); return po ? poStatusOf(d, po) : x.status }
  if (x.type === 'sales_invoice') { const v = d.invoices.find(o => o.id === x.id); return v ? invoiceStatus(v) : x.status }
  if (x.type === 'purchase_bill') { const b = d.bills.find(o => o.id === x.id); return b ? b.hold ? 'On hold' : billStatus(b, today()) : x.status }
  if (x.type === 'quotation') return d.quotations.find(o => o.id === x.id)?.status ?? x.status
  return x.status
}

/** One line at the top: finished, stopped, whom it waits for, or what is next. */
function headline(p: DocPath): string {
  if (p.stopped) return t('This process has stopped.')
  if (p.finished) return t('Everything is done.')
  const waits = p.steps.find(s => s.state === 'waiting')
  if (waits) {
    const who = waits.approvals.filter(a => a.status === 'pending').flatMap(a => a.levels.filter(l => l.state === 'waiting').map(l => l.who))
    return who.length ? tf('{step} waits for approval by {who}.', { step: t(waits.label), who: list(who) }) : tf('{step} waits for approval.', { step: t(waits.label) })
  }
  const next = p.steps.filter(s => s.state === 'now' || s.state === 'part' && s.who.length > 0)
  return next.length ? tf('Next: {step}.', { step: list(next.map(s => t(s.label))) }) : t('Nothing can be done right now.')
}

function LevelLine({ l }: { l: PathLevel }) {
  return <li className={`lp-level lp-level-${l.state}`} data-testid={`lp-level-${l.level}`} data-state={l.state}>
    {l.state === 'done' ? <Check size={14} aria-hidden /> : l.state === 'waiting' ? <Clock size={14} aria-hidden /> : l.state === 'stopped' ? <Ban size={14} aria-hidden /> : <Circle size={14} aria-hidden />}
    <div>
      <span dir="auto">{l.who}</span>{l.together && <span className="muted"> · {t('at the same time')}</span>}
      {l.by.map((b, i) => <div key={i} className="small muted">{tf(DECIDED[b.decision] ?? 'Decided by {who}', { who: b.name })}{b.actingFor ? ` ${tf('for {who}', { who: b.actingFor })}` : ''} · {when(b.at)}{b.reason ? <span dir="auto"> · "{b.reason}"</span> : null}</div>)}
      {l.state === 'waiting' && <div className="small">{l.since ? tf('Waiting since {date}', { date: when(l.since) }) : t('Waiting')}{l.dueAt ? ` · ${tf('to be decided by {date}', { date: when(l.dueAt) })}` : ''}{l.escalated && <b className="lp-late"> · {t('late')}</b>}</div>}
      {l.state === 'later' && <div className="small muted">{t('After the level before')}</div>}
    </div>
  </li>
}
function ApprovalTrail({ a }: { a: PathApproval }) {
  return <div className="lp-approval" data-testid={`lp-approval-${a.docNo}`} data-status={a.status}>
    <div className="small"><ShieldCheck size={13} aria-hidden /> <b>{t(ASKED[a.status] ?? a.status)}</b> · {a.docNo}{a.rule && <> · <span dir="auto">{a.rule}</span></>}</div>
    <div className="small muted">{tf('Sent by {who} on {date}', { who: a.sentBy, date: when(a.sentAt) })}</div>
    <ol>{a.levels.map(l => <LevelLine key={l.level} l={l} />)}</ol>
  </div>
}

function StepRow({ s, flow, onOpen, spec, state }: { state: (d: PathDoc) => string; s: PathStep; flow: DocPath['flow']; onOpen: (x: DrawerSpec) => void; spec: (d: PathDoc) => DrawerSpec | null }) {
  const st = STATE[s.state], Icon = st.icon
  const doc = (d: PathDoc, i: number): ReactNode => {
    const to = d.here || flow === 'transfer' ? null : spec(d)
    return <div key={`${d.id}-${i}`} className="lp-doc small" data-testid={`lp-doc-${d.no}`}>
      {to ? <button type="button" className="link" onClick={() => onOpen(to)} data-testid={`lp-open-${d.no}`}><b>{d.no}</b></button> : <b>{d.no}</b>}
      {d.here && flow !== 'transfer' && <span className="pchip ph-this">{t('this document')}</span>}
      <span> · {statusOf(s.state === 'waiting' && d.status === 'draft' && s.approvals.some(a => a.status === 'pending' && a.docNo === d.no) ? 'Awaiting approval' : state(d))}</span>
      <span className="muted">{d.by ? ` · ${d.by}` : ''}{d.at ? ` · ${when(d.at)}` : d.date ? ` · ${fmtDate(d.date)}` : ''}</span>
    </div>
  }
  return <li className={cx('lp-step', `lp-${s.state}`)} data-testid={`lp-step-${s.id}`} data-state={s.state}>
    <span className="lp-dot"><Icon size={14} aria-hidden /></span>
    <div className="lp-body">
      <div className="lp-name"><b>{t(s.label)}</b> <Badge tone={st.tone}>{t(st.label)}</Badge>{s.optional && s.state === 'later' && <span className="small muted"> {t('Optional')}</span>}</div>
      {s.docs.map(doc)}
      {s.hidden > 0 && <div className="small muted" data-testid={`lp-hidden-${s.id}`}>{s.hidden === 1 ? t('1 document you cannot open') : tf('{n} documents you cannot open', { n: s.hidden })}</div>}
      {s.left && <div className="small lp-left" data-testid={`lp-left-${s.id}`}>{tf(LEFT[s.left.what], { n: fmtQty(Number(s.left.qty)) })}</div>}
      {s.approvals.map((a, i) => <ApprovalTrail key={i} a={a} />)}
      {s.who.length > 0 && s.state !== 'waiting' && <div className="small" data-testid={`lp-who-${s.id}`}>{tf('Can be done by {who}', { who: list(s.who) })}{s.more > 0 ? ` ${tf('and {n} more', { n: s.more })}` : ''}</div>}
      {s.expects && <div className="small lp-expects" data-testid={`lp-expects-${s.id}`}><ShieldCheck size={13} aria-hidden /> {tf('Will need approval: {rule}', { rule: s.expects.rule })}{s.expects.who.length ? ` · ${list(s.expects.who)}` : ''}</div>}
      {s.moves && s.who.length > 0 && s.state !== 'waiting' && <div className="small muted">{t(s.moves)}</div>}
    </div>
  </li>
}

function Path({ of }: { of: ProgressOf }) {
  const { idx, openDrawer, refreshTick } = useApp()
  const [got, setGot] = useState<{ p?: DocPath; err?: string }>({})
  // read again when the books are read again (something was done here or elsewhere), and on Refresh
  const books = idx.data
  useEffect(() => {
    let live = true
    progressOnServer(of.type, of.id).then(p => { if (live) setGot({ p }) }, (e: Error) => { if (live) setGot({ err: e.message }) })
    return () => { live = false }
  }, [of.type, of.id, books, refreshTick])
  const scopeName = (x: string) => { const [kind, id = ''] = x.split(':'); return kind === 'company' ? t('Company') : kind === 'branch' ? idx.branches.get(id)?.name ?? t('Branch') : id }
  if (got.err) return <p className="banner warn" role="alert" data-testid="lp-error"><AlertTriangle size={15} aria-hidden /> {got.err}</p>
  const p = got.p
  if (!p) return <p className="small muted" role="status">{t('Loading…')}</p>
  return <>
    <p className={cx('lp-head', p.stopped && 'lp-head-stop', p.finished && 'lp-head-done')} data-testid="lp-head">{headline(p)}</p>
    <ol className="lp-steps">{p.steps.map(s => <StepRow key={s.id} s={s} flow={p.flow} onOpen={x => openDrawer({ ...x, keep: true } as DrawerSpec)} spec={d => opens(books, d)} state={d => stateOf(books, d)} />)}</ol>
    {p.setup.length > 0 && <p className="small muted" data-testid="lp-setup">{tf('This document follows: {setup}', { setup: p.setup.map(s => tf('{scope}, version {n}', { scope: scopeName(s.scope), n: s.versionNo })).join(' + ') })}</p>}
  </>
}

/** A document whose own steps are all its way (a cheque, an expense claim, payroll, a service call…): the same panel, drawn from those steps. */
export interface OwnStep { label: string; state: Step['state'] | 'stopped'; sub?: string; /** who does it, while it is next */ who?: string }
const OWN: Record<OwnStep['state'], PathStep['state']> = { done: 'done', current: 'now', todo: 'later', stopped: 'stopped' }
/** A payroll: HR prepares it, Finance approves and pays it. */
export const payrollSteps = (r: { status: string; approvedOn?: string | null; paidOn?: string | null; approval?: { status: string } }, prepared: string, approvedBy = ''): OwnStep[] => [
  { label: 'Prepared', sub: prepared, state: 'done' },
  { label: 'Approved', sub: r.approvedOn ? [fmtDate(r.approvedOn), approvedBy].filter(Boolean).join(' · ') : r.approval?.status === 'pending' ? t('Waiting for approval') : '', state: r.status === 'Draft' ? 'current' : 'done', who: 'Finance' },
  { label: 'Paid via WPS', sub: r.paidOn ? fmtDate(r.paidOn) : '', state: r.status === 'Paid' ? 'done' : r.status === 'Approved' ? 'current' : 'todo', who: 'Finance' }]
/** A project: its tasks, then its completion. */
export const projectSteps = (p: { start: string; end: string; status: string }, tasks: { done: number; tasks: number }): OwnStep[] => {
  const over = p.status === 'Completed', all = tasks.tasks > 0 && tasks.done >= tasks.tasks
  if (p.status === 'Cancelled') return [{ label: 'Started', sub: fmtDate(p.start), state: 'done' }, { label: 'Cancelled', state: 'stopped' }]
  return [{ label: 'Started', sub: fmtDate(p.start), state: 'done' }, { label: 'Tasks done', sub: tf('{done} of {all}', { done: tasks.done, all: tasks.tasks }), state: over || all ? 'done' : 'current' },
    { label: 'Completed', sub: `${t('Due')} ${fmtDate(p.end)}${p.status === 'On hold' ? ` · ${tStatus('On hold')}` : ''}`, state: over ? 'done' : all ? 'current' : 'todo' }]
}
function OwnPath({ steps: given }: { steps: OwnStep[] }) {
  // where the document marks no step as the current one, the first still to do is the next
  const first = given.some(s => s.state === 'current' || s.state === 'stopped') ? undefined : given.find(s => s.state === 'todo'), steps = given.map(s => s === first ? { ...s, state: 'current' as const } : s)
  const stopped = steps.some(s => s.state === 'stopped'), finished = !stopped && steps.every(s => s.state === 'done'), next = steps.filter(s => s.state === 'current')
  const shown = stopped ? steps.filter(s => s.state === 'done' || s.state === 'stopped') : steps
  return <>
    <p className={cx('lp-head', stopped && 'lp-head-stop', finished && 'lp-head-done')} data-testid="lp-head">{stopped ? t('This process has stopped.') : finished ? t('Everything is done.') : tf('Next: {step}.', { step: list(next.map(s => t(s.label))) })}</p>
    <ol className="lp-steps">{shown.map((s, i) => { const state = OWN[s.state], st = STATE[state], Icon = st.icon
      return <li key={s.label} className={cx('lp-step', `lp-${state}`)} data-testid={`lp-step-${i + 1}`} data-state={state}>
        <span className="lp-dot"><Icon size={14} aria-hidden /></span>
        <div className="lp-body">
          <div className="lp-name"><b>{t(s.label)}</b> <Badge tone={st.tone}>{t(st.label)}</Badge></div>
          {s.sub && <div className="small muted">{s.sub}</div>}
          {s.who && s.state === 'current' && <div className="small">{tf('Can be done by {who}', { who: t(s.who) })}</div>}
        </div>
      </li> })}</ol>
  </>
}

export function ProgressButton({ of, steps, testid }: ({ of: ProgressOf; steps?: undefined } | { of?: undefined; steps: OwnStep[] }) & { testid: string }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  return <>
    <button type="button" className="link small ld-open" aria-haspopup="dialog" aria-expanded={!!anchor} onClick={e => setAnchor(e.currentTarget)} data-testid={testid}><Route size={13} aria-hidden /> {t('View progress')}</button>
    {anchor && <SidePanel anchor={anchor} onClose={() => setAnchor(null)} testid="live-path" title="Progress" sub={t('Where this document stands: what is done, who it waits for and what comes next.')}>{of ? <Path of={of} /> : <OwnPath steps={steps} />}</SidePanel>}
  </>
}

/** The strip of a document outside the chain boxes: its details, and View progress in the same place as on every other document. */
export function ProgressStrip({ items, bar, of, steps, testid }: { items: (Fact | false | null | undefined)[]; /** the hidden step bar's own steps */ bar?: Step[]
  /** its place in a sale or a purchase (server) */ of?: ProgressOf | false; /** or its own steps */ steps?: OwnStep[]; testid: string }) {
  const { server } = useApp()
  const path = server && of ? of : undefined
  const facts = bar ? <DocHead steps={bar} items={items} /> : <DocFacts items={items} />
  if (!path && !steps) return facts
  return <div className="chain-steps">{facts}<p className="chain-hint small chain-links">{path ? <ProgressButton key={path.id} of={path} testid={testid} /> : <ProgressButton steps={steps!} testid={testid} />}</p></div>
}
