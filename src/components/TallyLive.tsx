/* Settings › Data Import › Live from Tally (2 Jan 2027, the owner: "can we do the tally connector"): a small program on the PC where
   Tally is open sends what is new there to PROfixs. Four steps, one on screen at a time: Install, Choose company, Check, Live.
   Tally is only read. Nothing is added before the Start button; what is here already is never changed. With Masters and balances the
   open bills, balances and stock of the day before the start date come in once, at Start, checked like a file. Server build only. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Download, Pause, Play, RefreshCw, Unplug } from 'lucide-react'
import { useApp } from '../lib/store'
import { api } from '../lib/server'
import { tallyNote } from '../lib/tallyNotes'
import { t as tx, tAttr, tCount, tf, tfParts } from '../lib/i18n'
import { downloadText, fmtDate, today } from '../lib/util'
import { Badge, Btn, DocStepper, Modal, Section } from './ui'
import { FieldHelp } from './FieldHelp'
import { FIELD_HELP } from '../lib/help/fields'
import { MasterSelect } from './MasterSelect'
import { guessWarehouse } from '../lib/tally'
import { GodownMap, isDifference, PlanBody, planParts, type TallyPlan } from './TallyPlan'

type Kind = 'customers' | 'suppliers' | 'accounts' | 'items'
type Counts = Record<Kind | 'units', number>
interface LogRow { id: string; at: string; kind: 'masters' | 'sales' | 'opening'; ok: boolean; summary: { message?: string; counts?: Counts; names?: Partial<Record<Kind, string[]>>; notes?: string[]; from?: string; to?: string; invoices?: number; lines?: number; date?: string; bills?: number; totals?: TallyPlan['totals'] } }
interface Link {
  step: 'install' | 'choose' | 'check' | 'live'; connected: boolean; waiting?: boolean; pc: string; online: boolean; lastSeen: string | null; tallyOpen: boolean; companies: string[]; tallyCompany: string; companyOpen: boolean
  bringSales: boolean; salesFrom: string | null; everyMinutes: number; preview: { counts: Counts; here: Counts; names: Record<Kind, string[]>; notes: string[] } | null; paused: boolean; asked: boolean
  /** the balances of this Tally company: wanted with the first read or not, from which day, and the day they came in */
  bring: 'all' | 'masters'; startDate: string | null; balancesIn: string | null; openingReady: boolean; openingLeft: number
  mastersAt: string | null; salesAt: string | null; salesDoneTo: string | null; log: LogRow[]
}
/** With no link yet the server sends only the step. */
const NONE: Link = { step: 'install', connected: false, pc: '', online: false, lastSeen: null, tallyOpen: false, companies: [], tallyCompany: '', companyOpen: false, bringSales: true, salesFrom: null, everyMinutes: 15, preview: null, paused: false, asked: false, bring: 'masters', startDate: null, balancesIn: null, openingReady: false, openingLeft: 0, mastersAt: null, salesAt: null, salesDoneTo: null, log: [] }
const KINDS: [Kind, string][] = [['customers', 'Customers'], ['suppliers', 'Suppliers'], ['accounts', 'Ledgers'], ['items', 'Items']]
const STEPS: Link['step'][] = ['install', 'choose', 'check', 'live']
const EVERY: [number, string][] = [[5, 'Every 5 minutes'], [15, 'Every 15 minutes'], [60, 'Every hour'], [1440, 'Once a day']]
/** Balances are as they stand at the end of the day before the start date. */
const dayBefore = (d: string | null) => (d ? new Date(Date.parse(`${d}T00:00:00Z`) - 86400_000).toISOString().slice(0, 10) : '')
/** 02 Jan 2027, 14:05 in Dubai. */
const when = (iso: string | null) => {
  if (!iso) return tx('Not yet')
  const d = new Date(new Date(iso).getTime() + 4 * 3600_000).toISOString()
  return `${fmtDate(d.slice(0, 10))}, ${d.slice(11, 16)}`
}

export function TallyLive() {
  const { can, serverAct, busy, toast, data, prefs, branchesAllowed, navigate } = useApp()
  const allowed = can('settings', 'create')
  const [l, setL] = useState<Link | null>(null)
  const [company, setCompany] = useState(''), [sales, setSales] = useState(true), [from, setFrom] = useState(`${Number(today().slice(0, 4)) - 1}-01-01`), [every, setEvery] = useState(15)
  const [asking, setAsking] = useState(false), [editing, setEditing] = useState(false), [newPc, setNewPc] = useState(false), [other, setOther] = useState(false)
  const branches = data.branches.filter(b => branchesAllowed === 'all' || branchesAllowed.includes(b.id))
  const [branch, setBranch] = useState(prefs.branch !== 'all' ? prefs.branch : branches[0]?.id ?? ''), [chosen, setChosen] = useState<Record<string, string>>({})
  const [plan, setPlan] = useState<(TallyPlan & { stores: string[] }) | null>(null), [first, setFirst] = useState('')
  const filled = useRef(false)
  const take = useCallback((x: Link) => {
    setL({ ...NONE, ...x })
    if (x.connected && !filled.current) { filled.current = true; setSales(x.bringSales); if (x.salesFrom) setFrom(x.salesFrom); setEvery(x.everyMinutes); setCompany(x.tallyCompany) }
  }, [])
  // the connector calls by itself, so the page looks again while it is open and in front
  useEffect(() => {
    if (!allowed) return
    let live = true, said = false
    const look = () => { if (document.hidden) return; api<Link>('GET', '/tally-link').then(x => { if (live) take(x) }, e => { if (live && !said) { said = true; toast('err', (e as Error).message) } }) }
    look(); const h = setInterval(look, 4000)
    return () => { live = false; clearInterval(h) }
  }, [allowed, take, toast])
  // what the balances would post, planned again when the branch or a warehouse is chosen
  const wh = (data.warehouses.find(w => w.branchId === branch && !w.subcontractor) ?? data.warehouses[0])?.id ?? ''
  const stores = plan?.stores, map = useMemo(() => Object.fromEntries((stores ?? []).map(g => [g, chosen[g] ?? guessWarehouse(data, g, wh)])), [stores, chosen, data, wh])
  const body = JSON.stringify({ godownMap: map, ...(wh ? { defaultWh: wh } : {}), ...(branch ? { branchId: branch } : {}) })
  const ready = l?.step === 'check' && l.openingReady ? `${l.tallyCompany}|${l.startDate ?? ''}` : ''
  useEffect(() => {
    if (!ready) return
    let live = true
    api<TallyPlan & { stores: string[] }>('POST', '/tally-link/opening', JSON.parse(body) as object).then(x => { if (live) setPlan(was => ({ ...x, stores: was && was.stores.join('|') === x.stores.join('|') ? was.stores : x.stores })) }, e => { if (live) { setPlan(null); toast('err', (e as Error).message) } })
    return () => { live = false }
  }, [ready, body, toast])
  const parts = useMemo(() => (plan ? planParts(plan) : null), [plan])

  if (!allowed) return <Section title={tx('Live from Tally')}><p className="small" data-testid="tlive-not-allowed">{tx('Only an administrator can connect Tally.')}</p></Section>
  if (!l) return <Section title={tx('Live from Tally')}><p className="small muted">{tx('Loading…')}</p></Section>

  const save = async (b: object, said: string) => { const r = await serverAct(() => api<Link>('PUT', '/tally-link', b), () => tx(said)); if (r) take(r); return !!r }
  const send = async (path: string, said: string, b: object = {}) => { const r = await serverAct(() => api<Link>('POST', `/tally-link/${path}`, b), () => tx(said)); if (r) { take(r); setPlan(null) } }
  /** What to bring and from which day: Tally is read again for it. */
  const opening = async (b: { bring?: 'all' | 'masters'; startDate?: string }, said: string) => { setPlan(null); setFirst(''); await save(b, said) }
  const download = async () => {
    const r = await serverAct(() => api<{ fileName: string; text: string }>('POST', '/tally-link/connector', {}), () => tx('Connector downloaded. Run it on the PC where Tally is open.'))
    if (r) { downloadText(r.fileName, r.text, 'application/octet-stream'); setL({ ...l, waiting: true }) }
  }
  const disconnect = async () => {
    const r = await serverAct(() => api<Link>('DELETE', '/tally-link'), () => tx('Tally is disconnected.'))
    if (r) { filled.current = false; setAsking(false); setEditing(false); setNewPc(false); setOther(false); setCompany(''); setPlan(null); take(r) }
  }
  // the wrong company read: choosing again needs no new connector
  const step = other && l.step === 'check' ? 'choose' : l.step
  const all = l.bring === 'all', waits = !l.preview || (all && !l.openingReady)
  const at = STEPS.indexOf(step), one = company || (l.companies.length === 1 ? l.companies[0]! : '')
  const state: [string, 'green' | 'amber' | 'red' | 'neutral'] = !l.online ? ['PC not connected', 'red'] : !l.tallyOpen ? ['Tally is closed', 'amber'] : l.tallyCompany && !l.companyOpen ? ['Company not open in Tally', 'amber'] : l.paused ? ['Paused', 'neutral'] : ['Connected', 'green']
  const fix = !l.online ? 'Switch on the PC where Tally runs, sign in to Windows and check its internet connection.' : !l.tallyOpen ? 'Open Tally on that PC. If it is open, press Alt+Z, choose Configure, then Client/Server configuration, set TallyPrime acts as to Both and Port to 9000, and restart Tally.'
    : l.tallyCompany && !l.companyOpen ? 'Open this company in Tally on that PC.' : ''

  const install = <ol className="imp-steps" data-testid="tlive-how">
    <li>{tfParts('On the PC where Tally runs, open TallyPrime and your company. Press {key}, then choose {path}. Set {acts} to {both} and {port} to {n}, save, and restart Tally.', { key: <kbd key="f">Alt+Z</kbd>, path: <b key="p">Configure › Client/Server configuration</b>, acts: <b key="a">TallyPrime acts as</b>, both: <b key="b">Both</b>, port: <b key="o">Port</b>, n: <b key="n">9000</b> })}</li>
    <li>{tx('Open PROfixs on that same PC, come to this page and download the connector. If you download it on another PC, copy the file over.')}
      <div className="imp-actions"><Btn variant="primary" icon={<Download size={15} />} disabled={busy} onClick={() => void download()} data-testid="tlive-download">{tx('Download the connector')}</Btn></div></li>
    <li>{tfParts('Double-click the file {file}. If Windows shows a warning, click {more}, then {run}.', { file: <b key="f">PROfixs Tally Connector.cmd</b>, more: <b key="m">More info</b>, run: <b key="r">Run anyway</b> })}</li>
  </ol>
  const options = <>
    <label className="tl-check"><input type="checkbox" checked={sales} onChange={e => setSales(e.target.checked)} data-testid="tlive-sales" /> <span>{tx('Bring in sales invoices as history, for last rates')}</span></label>
    {sales && <label className="tf"><span>{tx('Sales from')}<FieldHelp label="Sales from" hkey="sales-from" text={FIELD_HELP['sales-from']} /></span><input type="date" value={from} max={today()} onChange={e => setFrom(e.target.value)} data-testid="tlive-from" /></label>}
    <label className="tf"><span>{tx('Look for new records')}<FieldHelp label="Look for new records" hkey="look-for-new-records" text={FIELD_HELP['look-for-new-records']} /></span>
      <select value={every} onChange={e => setEvery(Number(e.target.value))} data-testid="tlive-every">{EVERY.map(([n, w]) => <option key={n} value={n}>{tx(w)}</option>)}</select></label>
  </>
  const values = { bringSales: sales, ...(sales && from ? { salesFrom: from } : {}), everyMinutes: every }
  const pcLine = <div className="tl-state" data-testid="tlive-state"><Badge tone={state[1]}>{tx(state[0])}</Badge><span>{tf('PC {pc}', { pc: l.pc || '?' })}</span><span className="muted small">{tf('Last contact {when}', { when: when(l.lastSeen) })}</span></div>
  const fixLine = fix && <div className="callout warn" data-testid="tlive-fix">{tx(fix)}</div>
  const disc = <Btn variant="ghost" icon={<Unplug size={15} />} onClick={() => setAsking(true)} data-testid="tlive-disconnect">{tx('Disconnect')}</Btn>

  return <div data-testid="tlive">
    <div className="card pad tally-steps"><DocStepper steps={['Install', 'Choose company', 'Check', 'Live'].map((label, i) => ({ label, state: i < at || step === 'live' ? 'done' : i === at ? 'current' : 'todo' }))} /></div>

    {l.step === 'install' && <Section title={tx('1. Install the connector')}>
      <p className="small muted">{tx('New customers, suppliers, ledgers and items in Tally then come here by themselves, with past sales for last rates. The first time it also brings in your open bills, balances and stock, once, after you have checked them. Tally is only read and never changed.')}</p>
      {install}
      {l.waiting && <p className="small" role="status" data-testid="tlive-waiting"><RefreshCw size={14} className="tl-spin" aria-hidden /> {tx('Waiting for the connector. This page goes on by itself when it is running. The file works once, for 24 hours.')}</p>}
    </Section>}

    {step === 'choose' && <Section title={tx('2. Choose the Tally company')} actions={disc}>
      {pcLine}{fixLine}
      {l.companies.length > 0 && <>
        <div className="toolbar slim tally-opts tl-opts">
          <label className="tf"><span>{tx('Tally company')}<FieldHelp label="Tally company" hkey="tally-company" text={FIELD_HELP['tally-company']} /></span><select value={one} onChange={e => setCompany(e.target.value)} data-testid="tlive-company">{l.companies.length > 1 && <option value="">{tx('Choose…')}</option>}{l.companies.map(c => <option key={c} value={c}>{c}</option>)}</select></label>
          {options}
        </div>
        <div className="imp-actions"><Btn variant="primary" disabled={!one || busy} onClick={() => void save({ tallyCompany: one, ...values }, 'Reading Tally. Nothing is added yet.').then(ok => { if (ok) setOther(false) })} data-testid="tlive-read">{tx('Read this company')}</Btn></div>
      </>}
    </Section>}

    {step === 'check' && <Section title={<span>{tf('3. Check: {name}', { name: l.tallyCompany })}</span>} actions={disc}>
      {pcLine}{fixLine}
      {l.preview && !l.balancesIn && <div className="toolbar slim imp-opts tally-opts">
        <div className="tf"><span>{tx('Bring in')}</span><div className="seg" role="group" aria-label={tAttr('Bring in')}>{(['all', 'masters'] as const).map(b => <button key={b} type="button" className={l.bring === b ? 'on' : ''} aria-pressed={l.bring === b} disabled={busy} onClick={() => { if (l.bring !== b) void opening({ bring: b }, b === 'all' ? 'Reading the balances from Tally. Nothing is added yet.' : 'Only masters will come in.') }} data-testid={`tlive-bring-${b}`}>{tx(b === 'all' ? 'Masters and balances' : 'Masters only')}</button>)}</div></div>
        {all && <label className="tf"><span>{tx('Start date in PROfixs')}<FieldHelp label="Start date in PROfixs" hkey="start-date-in-profixs" text={FIELD_HELP['start-date-in-profixs']} /></span><input type="date" value={first || l.startDate || ''} max={today()} disabled={busy} onChange={e => { const d = e.target.value; setFirst(d); if (d >= '2000-01-01' && d <= today() && d !== l.startDate) void opening({ startDate: d }, 'Reading the balances from Tally. Nothing is added yet.') }} data-testid="tlive-start-date" /></label>}
        {all && <label className="tf"><span>{tx('Branch for the balances')}</span><MasterSelect kind="branch" newOnServer noOpen value={branch} onChange={setBranch} testid="tlive-branch">{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</MasterSelect></label>}
      </div>}
      {l.log[0] && !l.log[0].ok && waits && <div className="callout warn" data-testid="tlive-fault">{tallyNote(l.log[0].summary.message ?? '')}</div>}
      {!l.preview ? <p className="small muted" role="status" data-testid="tlive-reading">{tx('Reading Tally… A large company takes a few minutes. Nothing is added yet.')}</p> : all ? !plan ? <p className="small muted" role="status" data-testid="tlive-reading">{tf('Reading the balances of {date} from Tally… Nothing is added yet.', { date: fmtDate(dayBefore(l.startDate)) })}</p> : <>
        {plan.stores.length > 0 && <GodownMap godowns={plan.stores} map={map} onChange={(g, v) => setChosen(m => ({ ...m, [g]: v }))} />}
        <p className="small muted" data-testid="tlive-compare">{tf('These are the balances of {date}. Open the Trial Balance in Tally for that day and compare before you start.', { date: fmtDate(dayBefore(l.startDate)) })}</p>
        <PlanBody plan={plan} parts={parts} errs={plan.errors} warns={plan.warnings.filter(w => !isDifference(w))} balances />
        <p className="small muted">{tx('Records already here stay as they are. The balances, open bills and stock are posted once, when you click the button. After that only new records come in.')}</p>
      </> : <>
        <div className="tally-tb" data-testid="tlive-preview"><table className="dt compact-table"><thead><tr><th>{tx('From Tally')}</th><th className="num">{tx('To be added')}</th><th className="num">{tx('Already here')}</th></tr></thead>
          <tbody>{KINDS.map(([k, w]) => <tr key={k} data-testid={`tlive-n-${k}`}><td>{tx(w)}{l.preview!.names[k].length > 0 && <details className="tl-names"><summary className="small">{tx('See names')}</summary><span className="small">{l.preview!.names[k].join(', ')}{l.preview!.counts[k] > l.preview!.names[k].length ? ', …' : ''}</span></details>}</td>
            <td className="num">{l.preview!.counts[k]}</td><td className="num">{k === 'accounts' ? '' : l.preview!.here[k]}</td></tr>)}</tbody></table></div>
        {l.preview.notes.length > 0 && <details className="callout tally-notes" data-testid="tlive-notes"><summary><b>{tf('Good to know ({n})', { n: l.preview.notes.length })}</b></summary><ul>{l.preview.notes.map(n => <li key={n}>{tallyNote(n)}</li>)}</ul></details>}
        {l.balancesIn && <p className="small muted" data-testid="tlive-balances-in">{tf('The balances of this company came in on {date}, so only new records come in now.', { date: fmtDate(l.balancesIn) })}</p>}
        <p className="small muted">{tx('Records already here stay as they are. Nothing is posted: no balance, stock or invoice changes.')}</p>
      </>}
      <div className="imp-actions">{l.preview && (!all || plan) && <Btn variant="primary" disabled={busy || (all && plan!.errors.length > 0)} onClick={() => void send('start', all ? 'The balances are in, and Tally is live.' : 'Tally is live. New records come in by themselves.', all ? JSON.parse(body) as object : {})} data-testid="tlive-start">{tx(all ? 'Bring in balances and start' : 'Start')}</Btn>}
        {busy && all && plan && <span className="small muted" role="status">{tx('Importing… A large company takes a few minutes. Keep this page open.')}</span>}
        {l.companies.length > 1 && <Btn variant="ghost" onClick={() => setOther(true)} data-testid="tlive-other">{tx('Choose another company')}</Btn>}</div>
    </Section>}

    {l.step === 'live' && <Section title={<span>{tf('Live: {name}', { name: l.tallyCompany })}</span>} actions={disc}>
      {pcLine}{fixLine}
      <dl className="tally-set tl-facts" data-testid="tlive-facts">
        <div><dt>{tx('Customers, suppliers, ledgers and items')}</dt><dd>{l.mastersAt ? when(l.mastersAt) : tx('Reading…')}</dd></div>
        <div><dt>{tx('Sales history')}</dt><dd>{!l.bringSales ? tx('Off') : l.salesAt ? when(l.salesAt) : l.salesDoneTo ? tf('Reading… up to {date}', { date: fmtDate(l.salesDoneTo) }) : tx('Reading…')}</dd></div>
        <div><dt>{tx('Look for new records')}</dt><dd>{tx(EVERY.find(e => e[0] === l.everyMinutes)?.[1] ?? 'Every 15 minutes')}</dd></div>
      </dl>
      <div className="imp-actions">
        {!l.paused && <Btn variant="primary" icon={<RefreshCw size={15} />} disabled={busy || l.asked || !l.companyOpen} onClick={() => void send('sync', 'Tally will be read in a moment.')} data-testid="tlive-sync">{tx(l.asked && l.companyOpen ? 'Reading Tally…' : 'Sync now')}</Btn>}
        {l.paused ? <Btn variant="primary" icon={<Play size={15} />} disabled={busy} onClick={() => void save({ paused: false }, 'Tally is live again.')} data-testid="tlive-resume">{tx('Resume')}</Btn>
          : <Btn icon={<Pause size={15} />} disabled={busy} onClick={() => void save({ paused: true }, 'Paused. Nothing comes in from Tally until you click Resume.')} data-testid="tlive-pause">{tx('Pause')}</Btn>}
        {!l.balancesIn && !editing && <Btn disabled={busy || !l.companyOpen} onClick={() => void opening({ bring: 'all', startDate: today() }, 'Reading the balances from Tally. Nothing is added yet.')} data-testid="tlive-balances">{tx('Bring in opening balances')}</Btn>}
        {!editing && <Btn variant="ghost" onClick={() => setEditing(true)} data-testid="tlive-edit">{tx('Change settings')}</Btn>}
        {!l.online && !newPc && <Btn variant="ghost" onClick={() => setNewPc(true)} data-testid="tlive-newpc">{tx('Tally moved to another PC')}</Btn>}
      </div>
      {newPc && <div className="tl-box">{install}</div>}
      {editing && <div><div className="toolbar slim tally-opts tl-opts">{options}</div>
        <div className="imp-actions"><Btn variant="primary" disabled={busy} onClick={() => void save(values, 'Settings saved.').then(ok => { if (ok) setEditing(false) })} data-testid="tlive-save">{tx('Save')}</Btn><Btn variant="ghost" onClick={() => setEditing(false)}>{tx('Cancel')}</Btn></div></div>}
      <h4 className="tl-h">{tx('What came in')}</h4>
      {l.log.length === 0 ? <p className="small muted">{tx('Nothing yet.')}</p> : <ul className="plain tl-log" data-testid="tlive-log">{l.log.map(r => <li key={r.id}>
        <span className="small muted">{when(r.at)}</span>
        <div>{!r.ok ? <><Badge tone="red">Failed</Badge> {tallyNote(r.summary.message ?? '')}</>
          : r.kind === 'sales' ? tf('Sales {from} to {to}: {n}, {lines}', { from: fmtDate(r.summary.from), to: fmtDate(r.summary.to), n: tCount(r.summary.invoices ?? 0, 'invoice', 'invoices'), lines: tCount(r.summary.lines ?? 0, 'line', 'lines') })
          : r.kind === 'opening' ? <>{tf('Opening balances of {date}', { date: fmtDate(r.summary.date) })}: {[tCount(r.summary.bills ?? 0, 'open bill', 'open bills'), ...KINDS.filter(([k]) => r.summary.counts?.[k]).map(([k, w]) => `${tx(w)}: ${tf('{n} added', { n: r.summary.counts![k] })}`)].join(' · ')} <Btn size="sm" variant="ghost" onClick={() => navigate({ module: 'finance', page: 'trial-balance' })} data-testid="tlive-open-tb">{tx('Open Trial Balance')}</Btn></>
          : KINDS.filter(([k]) => r.summary.counts?.[k]).map(([k, w]) => `${tx(w)}: ${tf('{n} added', { n: r.summary.counts![k] })}`).join(' · ') || tx('Renamed in Tally')}
          {(Object.values(r.summary.names ?? {}).some(x => x.length) || !!r.summary.notes?.length) && <details className="tl-names"><summary className="small">{tx('Details')}</summary>
            {KINDS.filter(([k]) => r.summary.names?.[k]?.length).map(([k, w]) => <p key={k} className="small"><b>{tx(w)}:</b> {r.summary.names![k]!.join(', ')}{(r.summary.counts?.[k] ?? 0) > r.summary.names![k]!.length ? ', …' : ''}</p>)}
            {r.summary.notes?.map(n => <p key={n} className="small">{tallyNote(n)}</p>)}</details>}</div></li>)}</ul>}
    </Section>}

    {asking && <Modal ask title="Disconnect Tally?" onClose={() => setAsking(false)} testid="tlive-ask"
      actions={<><Btn onClick={() => setAsking(false)}>{tx('Keep it')}</Btn><Btn variant="danger" disabled={busy} onClick={() => void disconnect()} data-testid="tlive-ask-yes">{tx('Disconnect')}</Btn></>}>
      <p>{tx('Nothing more comes in from Tally, and the connector removes itself from that PC. Everything already brought in stays.')}</p></Modal>}
  </div>
}
