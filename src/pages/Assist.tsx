import { useEffect, useMemo, useState } from 'react'
import { AiBadge, takeFocus } from '../components/AiBadge'
import { Sparkles, TrendingUp, ShieldAlert, SearchCheck, HardHat, Send } from 'lucide-react'
import { useApp } from '../lib/store'
import { runAction, ask, anomalies, companyAssistants, demandForecast, paymentRisk, projectForecast, type Answer } from '../lib/ai'
import { DataTable } from '../components/DataTable'
import { Btn, PageHeader, Section, Badge } from '../components/ui'
import type { ModuleId } from '../lib/types'
import { DocReader, BankMatchLink, CashForecast } from './AiTools'

const SAMPLES = ['Create a quote for Corniche with last month\'s prices', 'Reorder low stock', 'Who owes us the most?', 'What will run out of stock?', 'Sales last month', 'Which project is over budget?', 'Visas expiring']

export function AssistPage() {
  const { idx, navigate, act, user, busy, markDemo } = useApp()
  const d = idx.data
  const show = companyAssistants(d)
  const [q, setQ] = useState('')
  const [a, setA] = useState<(Answer & { q: string }) | null>(null)
  const fc = useMemo(() => show.forecast ? demandForecast(d).filter(x => x.order > 0).slice(0, 8) : [], [d, show.forecast])
  const risk = useMemo(() => show.risk ? paymentRisk(d).filter(x => x.owed > 0).slice(0, 8) : [], [d, show.risk])
  const anom = useMemo(() => anomalies(d), [d])
  const pf = useMemo(() => show.projects ? projectForecast(idx) : [], [idx, show.projects])
  useEffect(() => { takeFocus() }, [])
  const go = (question: string) => { markDemo('ai:ask'); setQ(question); setA({ ...ask(idx, question), q: question }) }
  return (
    <div>
      <PageHeader title="PROfix Assist" subtitle={<span className="muted">Forecasts, risks and checks worked out from your own records, chosen for your industry. Ask in plain words and it points you to the screen with the detail.</span>} />
      <div id="ai-ask"><Section className="assist-ask" title={<span><Sparkles size={16} aria-hidden /> Ask, or tell it what to do <AiBadge /></span>}>
        <form className="inline-form" onSubmit={e => { e.preventDefault(); if (q.trim()) go(q) }}>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Ask, or tell it what to do: e.g. create a quote for Corniche with last month's prices" aria-label="Question" data-testid="assist-q" />
          <Btn variant="primary" icon={<Send size={15} />} type="submit" data-testid="assist-ask">Ask</Btn>
        </form>
        <div className="login-chips">{SAMPLES.map(s => <button key={s} className="chip-toggle" onClick={() => go(s)}>{s}</button>)}</div>
        {a && <div className="assist-answer" data-testid="assist-answer"><p><b>{a.q}</b></p><p>{a.text}</p>{a.go && <button className="link small" onClick={() => navigate({ module: a.go!.module as ModuleId, page: a.go!.page })}>Open the detail</button>}
          {a.action && <Btn variant="primary" disabled={busy} onClick={() => { let r: ReturnType<typeof runAction> | null = null; if (act(dd => { r = runAction(dd, a.action!, user.id, user.name) }, 'Draft created.') && r) { markDemo('ai:cmd') }; if (r) { const rr = r as ReturnType<typeof runAction>; setA({ q: a.q, text: `Done: ${rr.docNo} created as a draft for you to check and send.`, go: { module: rr.module, page: rr.page } }) } }} data-testid="assist-act">{a.action.label}</Btn>}</div>}
        <p className="small muted">Runs on this company's data inside the browser. In production the same questions can go to Claude with these figures as context.</p>
      </Section></div>
      <DocReader />
      <CashForecast />
      <BankMatchLink />
      <div className="assist-grid">
        {show.forecast && <Section className="ai-anchor" title={<span id="ai-forecast"><TrendingUp size={16} aria-hidden /> Demand forecast and reorder <AiBadge /></span>}>
          <p className="small muted">Last 12 weeks of sales, weighted for the trend, against stock on hand plus the reorder level.</p>
          <div data-testid="assist-forecast"><DataTable compact cols={[{ key: 'sku', label: 'Item' }, { key: 'weekly', label: 'Per week', type: 'num' }, { key: 'trend', label: 'Trend %', type: 'num' }, { key: 'stock', label: 'In stock', type: 'qty' }, { key: 'cover', label: 'Weeks of cover', type: 'num' }, { key: 'order', label: 'Order now', type: 'qty' }, { key: 'value', label: 'Value', type: 'aed', total: true }]}
            rows={fc.map(x => ({ _id: x.sku, ...x, cover: x.cover === Infinity ? 99 : x.cover }))} empty="Stock covers the next four weeks." /></div>
        </Section>}
        {show.risk && <Section title={<span id="ai-risk"><ShieldAlert size={16} aria-hidden /> Late-payment risk <AiBadge /></span>}>
          <p className="small muted">Scored from how late each customer has paid before, how much is overdue and for how long.</p>
          <div data-testid="assist-risk"><DataTable compact cols={[{ key: 'name', label: 'Customer' }, { key: 'owed', label: 'Owed', type: 'aed' }, { key: 'score', label: 'Risk', render: r => <Badge tone={r.level === 'High' ? 'red' : r.level === 'Medium' ? 'amber' : 'green'}>{String(r.level)} {String(r.score)}</Badge> }, { key: 'why', label: 'Why' }]}
            rows={risk.map(x => ({ _id: x.id, name: x.name, owed: x.owed, score: x.score, level: x.level, why: x.why.join(' · ') || 'Pays on time' }))} /></div>
        </Section>}
        {show.projects && <Section title={<span id="ai-projects"><HardHat size={16} aria-hidden /> Projects: cost at completion <AiBadge /></span>}>
          <p className="small muted">Earned value: the share of tasks done against cost so far gives the cost performance index and where the job will finish.</p>
          <div data-testid="assist-projects"><DataTable compact cols={[{ key: 'no', label: 'Project' }, { key: 'name', label: 'Name' }, { key: 'progress', label: 'Done %', type: 'num' }, { key: 'budget', label: 'Budget', type: 'aed' }, { key: 'spent', label: 'Spent', type: 'aed' }, { key: 'eac', label: 'Forecast at end', type: 'aed' }, { key: 'risk', label: 'Status', render: r => <Badge tone={r.risk === 'Over budget' ? 'red' : r.risk === 'Watch' ? 'amber' : 'green'}>{String(r.risk)}</Badge> }]}
            rows={pf.map(x => ({ _id: x.id, ...x, eac: x.eac ?? 0 }))} /></div>
        </Section>}
        <Section title={<span id="ai-checks"><SearchCheck size={16} aria-hidden /> Checks on the books <AiBadge /></span>}>
          <p className="small muted">Bills far above a supplier's usual amount, likely duplicate bills, and manual journals on weekends or in round sums.</p>
          {anom.length ? <ul className="assist-anom" data-testid="assist-anomalies">{anom.slice(0, 8).map((x, i) => <li key={i}><Badge tone={x.severity === 'High' ? 'red' : 'amber'}>{x.kind}</Badge> <b>{x.ref}</b> <span className="small">{x.detail}</span></li>)}</ul>
            : <p className="small" data-testid="assist-anomalies">Nothing unusual found.</p>}
        </Section>
      </div>
    </div>
  )
}
