import { useOnRefresh } from '../lib/useOnRefresh'
import { useEffect, useMemo, useState } from 'react'
import { AiBadge, takeFocus } from '../components/AiBadge'
import { Sparkles, TrendingUp, ShieldAlert, SearchCheck, HardHat, Send } from 'lucide-react'
import { useApp } from '../lib/store'
import { runAction, ask, anomalies, companyAssistants, demandForecast, paymentRisk, projectForecast, type Action, type Answer } from '../lib/ai'
import { DataTable } from '../components/DataTable'
import { Btn, PageHeader, Section, Badge } from '../components/ui'
import type { ModuleId } from '../lib/types'
import { DocReader, BankMatchLink, CashForecast } from './AiTools'
import { SERVER, draftSaved, purchaseOrderOnServer, quotationOnServer } from '../lib/server'
import { ownFirstStore } from '../components/CrmFields'
import { t as tr, tf, tAttr } from '../lib/i18n'
import { addDays, today } from '../lib/util'
import { SmartAlerts } from '../components/SmartAlerts'
import { AskResult, AskUsage, AskOffNote } from '../components/AskAnswer'
import { aiAskOnServer, aiStatusOnServer, type AiStatus, type AskAnswer } from '../lib/assistServer'

/** With AI Ask on (server): questions it answers from the reports. It only reads; it does not create documents. */
const AI_SAMPLES = ['Sales last month by customer', 'Who owes us the most?', 'What needs my attention today?', 'Items below reorder level', 'Expenses this month by account', 'Profit this year so far', 'Sales by month this year']
const SAMPLES = ['Create a quote for Corniche with last month\'s prices', 'Reorder low stock', 'Who owes us the most?', 'What will run out of stock?', 'Sales last month', 'Which project is over budget?', 'Visas expiring']

export function AssistPage() {
  const { idx, navigate, act, user, busy, markDemo, server, serverAct, openDrawer, can, prefs, branchesAllowed } = useApp()
  const d = idx.data
  const show = companyAssistants(d)
  const [q, setQ] = useState('')
  const [a, setA] = useState<(Answer & { q: string }) | null>(null)
  const fc = useMemo(() => show.forecast ? demandForecast(d).filter(x => x.order > 0).slice(0, 8) : [], [d, show.forecast])
  const risk = useMemo(() => show.risk ? paymentRisk(d).filter(x => x.owed > 0).slice(0, 8) : [], [d, show.risk])
  const anom = useMemo(() => anomalies(d), [d])
  const pf = useMemo(() => show.projects ? projectForecast(idx) : [], [idx, show.projects])
  useEffect(() => { takeFocus() }, [])
  // 15 Dec: on the server, AI Ask (a paid add-on, off by default) answers any question from the reports through Claude;
  // while it is off, the fixed answers below work as before
  const [ai, setAi] = useState<AiStatus | null>(null)
  const [srv, setSrv] = useState<{ q: string; a: AskAnswer } | null>(null)
  const [asking, setAsking] = useState(false)
  useEffect(() => { if (SERVER) aiStatusOnServer().then(setAi, () => setAi(null)) }, [])
  useOnRefresh(() => { if (SERVER) aiStatusOnServer().then(setAi, () => setAi(null)) })
  const goAi = async (question: string) => {
    setQ(question); setA(null); setAsking(true)
    try { const r = await aiAskOnServer(question); setSrv({ q: question, a: r }); setAi(s => s ? { ...s, used: r.usage.used, cap: r.usage.cap } : s) }
    catch (e) { setSrv({ q: question, a: { status: 'error', answer: (e as Error).message, data: null, chart: 'none', tools: [], tokens: { input: 0, output: 0 }, usage: { used: ai?.used ?? 0, cap: ai?.cap ?? 0, month: ai?.month ?? '' } } }); aiStatusOnServer().then(setAi, () => undefined) }
    finally { setAsking(false) }
  }
  const aiOn = SERVER && !!ai?.enabled && ai.canAsk
  const go = (question: string) => { if (SERVER && ai?.enabled && ai.canAsk) { void goAi(question); return } markDemo('ai:ask'); setQ(question); setA({ ...ask(idx, question), q: question }) }
  // only for those who may save what it proposes
  const mayRun = (x: Action) => !server || (x.kind === 'quote' ? can('sales', 'create') : can('procurement', 'create'))
  /** On the server the proposal is saved as drafts through the same calls as New quotation and New purchase order. */
  const runOnServer = async (x: Action, question: string) => {
    if (x.kind === 'quote') {
      const wh = ownFirstStore(d.warehouses, prefs.warehouse, branchesAllowed), branchId = d.warehouses.find(w => w.id === wh)?.branchId ?? ''
      const q = await serverAct(() => quotationOnServer({ customerId: x.customerId!, branchId, wh, lines: x.lines, draft: true }), q => draftSaved(q, `Quotation ${q.docNo}`, `Quotation ${q.docNo} saved as a draft.`, `Quotation ${q.docNo} is ready to send.`))
      if (q) { setA({ q: question, text: tf('Done: {no} created as a draft for you to check and send.', { no: q.docNo }), go: { module: 'sales', page: 'quotations' } }); openDrawer({ kind: 'quote', id: q.id }) }
      return
    }
    const nos: string[] = [], ids: string[] = []
    const ok = await serverAct(async () => {
      for (const g of x.groups ?? []) { const po = await purchaseOrderOnServer({ supplierId: g.supplierId, wh: g.wh ?? x.wh, date: today(), expected: addDays(today(), 7), lines: g.lines.map(l => ({ sku: l.sku, qty: l.qty, cost: l.price })) }); nos.push(po.docNo); ids.push(po.id) }
      return nos
    }, n => tf('{no} saved as a draft.', { no: n.join(', ') }))
    if (nos.length) { setA({ q: question, text: ok ? tf('Done: {no} created as a draft for you to check and send.', { no: nos.join(', ') }) : tf('{no} created as a draft, then one could not be saved. Ask again for the rest.', { no: nos.join(', ') }), go: { module: 'procurement', page: 'orders' } }); if (ok && ids.length === 1) openDrawer({ kind: 'po', id: ids[0]! }) }
  }
  return (
    <div>
      <PageHeader title="PROfixs Assist" subtitle={<span className="muted">{tr('Forecasts, risks and checks worked out from your own records, chosen for your industry. Ask in plain words and it points you to the screen with the detail.')}</span>} />
      {SERVER && <SmartAlerts />}
      <div id="ai-ask"><Section className="assist-ask" title={<span><Sparkles size={16} aria-hidden /> {tr(aiOn ? 'Ask about your books' : 'Ask, or tell it what to do')} <AiBadge /></span>}>
        <form className="inline-form" onSubmit={e => { e.preventDefault(); if (q.trim()) go(q) }}>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder={tAttr(aiOn ? 'Ask about your books in plain words: e.g. sales last month by customer' : "Ask, or tell it what to do: e.g. create a quote for Corniche with last month's prices")} aria-label={tAttr('Question')} data-testid="assist-q" />
          <Btn variant="primary" icon={<Send size={15} />} type="submit" disabled={asking} data-testid="assist-ask">{asking ? 'Asking…' : 'Ask'}</Btn>
        </form>
        <div className="login-chips">{(aiOn ? AI_SAMPLES : SAMPLES).map(s => <button key={s} className="chip-toggle" disabled={asking} onClick={() => go(s)}>{tr(s)}</button>)}</div>
        {a && <div className="assist-answer" data-testid="assist-answer"><p><b>{a.q}</b></p><p>{a.text}</p>{a.go && <button className="link small" onClick={() => navigate({ module: a.go!.module as ModuleId, page: a.go!.page })}>{tr('Open the detail')}</button>}
          {a.action && mayRun(a.action) && <Btn variant="primary" disabled={busy} onClick={() => { if (server) { void runOnServer(a.action!, a.q); return } let r: ReturnType<typeof runAction> | null = null; if (act(dd => { r = runAction(dd, a.action!, user.id, user.name) }, 'Draft created.') && r) { markDemo('ai:cmd') }; if (r) { const rr = r as ReturnType<typeof runAction>; setA({ q: a.q, text: `Done: ${rr.docNo} created as a draft for you to check and send.`, go: { module: rr.module, page: rr.page } }) } }} data-testid="assist-act">{a.action.label}</Btn>}</div>}
        {SERVER && ai?.enabled ? <>
          {asking && <p className="small muted" data-testid="ask-busy">{tr('Looking through your reports…')}</p>}
          {srv && !asking && <AskResult q={srv.q} a={srv.a} />}
          <AskUsage used={ai.used} cap={ai.cap} month={ai.month} />
        </> : <>
          <p className="small muted">{tr("Runs on this company's data inside the browser. In production the same questions can go to Claude with these figures as context.")}</p>
          {SERVER && <AskOffNote st={ai} />}
        </>}
      </Section></div>
      <DocReader bills={!!ai?.readBills} />
      <CashForecast />
      <BankMatchLink />
      <div className="assist-grid">
        {show.forecast && <Section className="ai-anchor" title={<span id="ai-forecast"><TrendingUp size={16} aria-hidden /> {tr('Demand forecast and reorder')} <AiBadge /></span>}>
          <p className="small muted">{tr('Last 12 weeks of sales, weighted for the trend, against stock on hand plus the reorder level.')}</p>
          <div data-testid="assist-forecast"><DataTable compact cols={[{ key: 'sku', label: 'Item' }, { key: 'weekly', label: 'Per week', type: 'num' }, { key: 'trend', label: 'Trend %', type: 'num' }, { key: 'stock', label: 'In stock', type: 'qty' }, { key: 'cover', label: 'Weeks of cover', type: 'num' }, { key: 'order', label: 'Order now', type: 'qty' }, { key: 'value', label: 'Value', type: 'aed', total: true }]}
            rows={fc.map(x => ({ _id: x.sku, ...x, cover: x.cover === Infinity ? 99 : x.cover }))} empty="Stock covers the next four weeks." /></div>
        </Section>}
        {show.risk && <Section title={<span id="ai-risk"><ShieldAlert size={16} aria-hidden /> {tr('Late-payment risk')} <AiBadge /></span>}>
          <p className="small muted">{tr('Scored from how late each customer has paid before, how much is overdue and for how long.')}</p>
          <div data-testid="assist-risk"><DataTable compact cols={[{ key: 'name', label: 'Customer' }, { key: 'owed', label: 'Owed', type: 'aed' }, { key: 'score', label: 'Risk', render: r => <Badge tone={r.level === 'High' ? 'red' : r.level === 'Medium' ? 'amber' : 'green'}>{tr(String(r.level))} {String(r.score)}</Badge> }, { key: 'why', label: 'Why' }]}
            rows={risk.map(x => ({ _id: x.id, name: x.name, owed: x.owed, score: x.score, level: x.level, why: x.why.join(' · ') || tr('Pays on time') }))} /></div>
        </Section>}
        {show.projects && <Section title={<span id="ai-projects"><HardHat size={16} aria-hidden /> {tr('Projects: cost at completion')} <AiBadge /></span>}>
          <p className="small muted">{tr('Earned value: the share of tasks done against cost so far gives the cost performance index and where the job will finish.')}</p>
          <div data-testid="assist-projects"><DataTable compact cols={[{ key: 'no', label: 'Project' }, { key: 'name', label: 'Name' }, { key: 'progress', label: 'Done %', type: 'num' }, { key: 'budget', label: 'Budget', type: 'aed' }, { key: 'spent', label: 'Spent', type: 'aed' }, { key: 'eac', label: 'Forecast at end', type: 'aed' }, { key: 'risk', label: 'Status', render: r => <Badge tone={r.risk === 'Over budget' ? 'red' : r.risk === 'Watch' ? 'amber' : 'green'}>{tr(String(r.risk))}</Badge> }]}
            rows={pf.map(x => ({ _id: x.id, ...x, eac: x.eac ?? 0 }))} /></div>
        </Section>}
        <Section title={<span id="ai-checks"><SearchCheck size={16} aria-hidden /> {tr('Checks on the books')} <AiBadge /></span>}>
          <p className="small muted">{tr("Bills far above a supplier's usual amount, likely duplicate bills, and manual journals on weekends or in round sums.")}</p>
          {anom.length ? <ul className="assist-anom" data-testid="assist-anomalies">{anom.slice(0, 8).map((x, i) => <li key={i}><Badge tone={x.severity === 'High' ? 'red' : 'amber'}>{x.kind}</Badge> <b>{x.ref}</b> <span className="small">{x.detail}</span></li>)}</ul>
            : <p className="small" data-testid="assist-anomalies">{tr('Nothing unusual found.')}</p>}
        </Section>
      </div>
    </div>
  )
}
