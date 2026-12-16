import { ss } from '../lib/tenants'
import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Check, ListChecks, X } from 'lucide-react'
import { useApp, type Route } from '../lib/store'
import type { Data, ModuleId } from '../lib/types'
import { DEMO } from '../lib/seed'
import { cx } from '../lib/util'
import { t, tf } from '../lib/i18n'

/** A snapshot of record counts when the presenter started, so each step can tell whether it was done in this session. */
type Base = Record<string, number>
const snap = (d: Data): Base => ({
  enquiries: d.enquiries.length, quotations: d.quotations.length, quotesSent: d.quotations.filter(q => q.status === 'Sent' || q.status === 'Accepted').length,
  salesOrders: d.salesOrders.length, delivered: d.salesOrders.filter(s => s.delivery).length, invoices: d.invoices.length,
  receipts: d.payments.filter(p => p.kind === 'receipt').length, supplierPay: d.payments.filter(p => p.kind === 'supplier').length,
  mrs: d.materialRequests.length, decided: d.approvals.filter(a => a.status !== 'Pending').length, rfqs: d.rfqs.length, awarded: d.rfqs.filter(r => r.status === 'Awarded').length,
  pos: d.pos.length, poReceipts: d.pos.reduce((s, p) => s + p.receipts.length, 0), bills: d.bills.length, returns: d.purchaseReturns.length,
  leavesDecided: d.leaves.filter(l => l.status !== 'Requested').length, payrolls: d.payrolls.length, payrollsPaid: d.payrolls.filter(p => p.status === 'Paid').length,
  reports: (d.customReports ?? []).length, journals: d.journals.length,
  pdcs: (d.pdcs ?? []).length, pdcMoves: (d.pdcs ?? []).reduce((s, c) => s + c.history.length, 0), salesReturns: (d.salesReturns ?? []).length, openings: (d.openingBatches ?? []).length, counts: (d.stockEntries ?? []).filter(e => e.purpose === 'Stock Count').length, landed: (d.landedCosts ?? []).length,
  assets: (d.assets ?? []).length, deps: (d.assets ?? []).reduce((s, a) => s + a.depreciated.length, 0), claims: (d.claims ?? []).length, claimsDecided: (d.claims ?? []).filter(c => c.status !== 'Submitted').length, budgets: (d.budgets ?? []).reduce((s, b) => s + b.amount, 0), lock: d.company.lockDate ? 1 : 0, fxPays: d.payments.filter(p => p.fx).length, revals: (d.fxRevaluations ?? []).length, projects: (d.projects ?? []).length, wos: (d.workOrders ?? []).length, runs: (d.workOrders ?? []).reduce((s, w) => s + w.entries.length, 0), boms: (d.boms ?? []).length, cfs: (d.customFields ?? []).length, ics: (d.interCos ?? []).length, apiKeys: (d.apiKeys ?? []).length, estimates: (d.estimates ?? []).length, portalPays: d.payments.filter(p => p.ref.includes('(portal)')).length, cfVals: Object.keys(d.customValues ?? {}).length, wfs: (d.workflows ?? []).length, wfActs: Object.values(d.wfStates ?? {}).reduce((s, x) => s + x.history.length, 0), time: (d.timesheets ?? []).length, projInv: d.invoices.filter(i => i.projectId).length, calls: (d.serviceCalls ?? []).length, resolved: (d.serviceCalls ?? []).filter(c => c.resolvedOn).length,
})
const KEY = 'qanat.demo.base'
/** Set by "Start Trading Demo" on the sign-in screen: open the guide on the three-step start. */
export const OPEN_KEY = 'qanat.demo.open'
interface Step { label: string; done: boolean; go?: Route }
interface Script { id: string; title: string; minutes: number; steps: Step[] }

export function DemoGuide({ collapsed, nav }: { collapsed: boolean; nav?: boolean }) {
  const app = useApp()
  const { data, views, prefs, setPrefs, demoProgress, navigate, available, can, route } = app
  const [open, setOpen] = useState(() => { try { if (ss.get(OPEN_KEY)) { ss.remove(OPEN_KEY); return true } } catch { /* ignore */ } return false })
  const [tab, setTab] = useState('ai')
  const [full, setFull] = useState(false)
  const base = useMemo<Base>(() => {
    try { const s = ss.get(KEY); if (s) { const b = JSON.parse(s) as Base & { seededOn?: string }; if ((b as { seededOn?: string }).seededOn === data.seededOn + data.version) return b } } catch { /* ignore */ }
    const b = snap(data); try { ss.set(KEY, JSON.stringify({ ...b, seededOn: data.seededOn + data.version })) } catch { /* ignore */ }
    return b
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.seededOn, data.version])
  const now = snap(data)
  const grew = (k: string) => now[k] > (base[k] ?? 0)
  const seen = (m: ModuleId, p: string) => !!demoProgress[`v:${m}:${p}`]
  const R = (module: ModuleId, page?: string): Route => ({ module, page })
  const trf = [...data.transfers].reverse().find(x => x.date >= data.seededOn && x.fromWh === DEMO.fromWh && x.toWh === DEMO.toWh && x.lines.some(l => l.sku === DEMO.sku))
  const canRfq = app.allPagesOf('procurement').some(p => p.id === 'rfqs')
  const scripts: Script[] = [
    { id: 'start', title: 'Start here', minutes: 3, steps: [
      { label: 'Find low stock: open the Low Stock report and click LED-12', done: seen('reports', 'low-stock'), go: R('reports', 'low-stock') },
      canRfq ? { label: 'Compare suppliers: three quotes side by side, award the best', done: seen('procurement', 'rfqs') || grew('rfqs'), go: R('procurement', 'rfqs') }
        : { label: 'Compare suppliers: open a purchase order and check its supplier', done: seen('procurement', 'orders'), go: R('procurement', 'orders') },
      { label: 'Prepare a quote: New quotation, from an enquiry or direct', done: grew('quotations'), go: R('sales', 'quotations') },
    ] },
    { id: 'ai', title: 'AI highlights', minutes: 5, steps: [
      { label: 'Home: the AI highlights strip shows what the AI does for this company', done: seen('reports', 'insights'), go: R('reports', 'insights') },
      { label: 'Read a supplier bill (or Emirates ID) into a draft and book it', done: !!demoProgress['ai:doc'], go: R('reports', 'assist') },
      { label: 'Tell it: "Create a quote for Corniche with last month\'s prices"', done: !!demoProgress['ai:cmd'], go: R('reports', 'assist') },
      { label: 'Ask: "Who owes us the most?"', done: !!demoProgress['ai:ask'], go: R('reports', 'assist') },
      { label: 'Bank matching: accept a suggested match', done: !!demoProgress['ai:bank'], go: R('reports', 'assist') },
      { label: 'Cash flow, next 13 weeks: click the lowest week', done: seen('reports', 'assist'), go: R('reports', 'assist') },
      { label: 'Drawing take-off: sample villa plan into BOQ lines (contracting)', done: !!demoProgress['ai:takeoff'], go: R('projects', 'estimates') },
    ] },
    { id: 'stock', title: 'Stock', minutes: 3, steps: [
      { label: 'Reports › Sharjah › Low Stock KPI, open LED-12', done: !!demoProgress.lowstock && !!demoProgress.item, go: R('reports', 'overview') },
      { label: 'Start a transfer of 20 from Dubai Main to Sharjah', done: !!trf, go: R('reports', 'low-stock') },
      { label: 'Dispatch: Dubai 64, Sharjah 6, 20 in transit', done: !!trf && trf.status !== 'Draft', go: R('inventory', 'transfers') },
      { label: 'Receive 20: Sharjah 26, LED-12 leaves low stock', done: trf?.status === 'Received', go: R('inventory', 'transfers') },
      { label: 'Count the shelves at a warehouse; differences post in one go', done: grew('counts'), go: R('inventory', 'count') },
      { label: 'Batches & Expiry: the sealant lot that expires first sells first', done: seen('inventory', 'batches'), go: R('inventory', 'batches') },
      { label: 'Add freight and duty to an import as landed cost', done: grew('landed') || seen('procurement', 'landed-costs'), go: R('procurement', 'landed-costs') },
      { label: 'Save “Sharjah Operations”, export, pin Reports', done: views.some(v => v.name.toLowerCase() === 'sharjah operations') && prefs.pinned.includes('reports'), go: R('reports', 'low-stock') },
      { label: 'Item variants: stock by wattage and colour', done: seen('inventory', 'variants'), go: R('inventory', 'variants') },
      { label: 'Inspect a goods receipt, reject units and decide the non-conformance', done: seen('inventory', 'quality'), go: R('inventory', 'quality') },
    ] },
    { id: 'sell', title: 'Sell', minutes: 4, steps: [
      { label: 'Open Sales home: shortcuts, numbers and trend', done: seen('sales', 'home'), go: R('sales', 'home') },
      { label: 'Log a customer enquiry', done: grew('enquiries'), go: R('sales', 'enquiries') },
      { label: 'Turn it into a quotation; a deep discount goes for approval', done: grew('quotations'), go: R('sales', 'quotations') },
      { label: 'Approve it as Finance (switch user), quotation is sent', done: now.quotesSent > base.quotesSent, go: R('reports', 'approvals') },
      { label: 'Customer accepts: create the sales order', done: grew('salesOrders'), go: R('sales', 'orders') },
      { label: 'Deliver from the warehouse; stock goes down', done: now.delivered > base.delivered, go: R('sales', 'orders') },
      { label: 'Tax invoice with 5% VAT, then record the receipt', done: grew('receipts'), go: R('sales', 'invoices') },
      { label: 'Customer returns goods: credit note against the invoice', done: grew('salesReturns'), go: R('sales', 'invoices') },
      { label: 'Customer portal: the customer pays an invoice by card', done: grew('portalPays'), go: R('sales', 'portal') },
      { label: 'Point of sale: open a shift, sell, close the drawer (retail)', done: seen('sales', 'pos'), go: R('sales', 'pos') },
    ] },
    { id: 'buy', title: 'Buy', minutes: 4, steps: [
      { label: 'Site raises a material request for Sharjah', done: grew('mrs'), go: R('procurement', 'requests') },
      { label: 'Approve it, transfer what other warehouses can spare', done: now.decided > base.decided, go: R('procurement', 'requests') },
      { label: 'Ask three suppliers for quotes and compare side by side', done: grew('rfqs') || seen('procurement', 'rfqs'), go: R('procurement', 'rfqs') },
      { label: 'Award the best offer; the purchase order is created', done: now.awarded > base.awarded || grew('pos'), go: R('procurement', 'rfqs') },
      { label: 'Receive the goods, part now and part later', done: now.poReceipts > base.poReceipts, go: R('procurement', 'orders') },
      { label: 'Book the supplier bill; a total that does not match is held', done: grew('bills'), go: R('finance', 'bills') },
      { label: 'Return damaged goods with a debit note', done: grew('returns'), go: R('procurement', 'returns') },
      { label: 'Supplier scorecards: on time, quality, filled, price', done: seen('procurement', 'scorecards'), go: R('procurement', 'scorecards') },
    ] },
    { id: 'money', title: 'Money', minutes: 3, steps: [
      { label: 'Finance home: cash, receivables, payables', done: seen('finance', 'home'), go: R('finance', 'home') },
      { label: 'Pay a supplier; payables go down', done: grew('supplierPay'), go: R('finance', 'supplier-payments') },
      { label: 'Tick the bank statement in Bank & Cash', done: seen('finance', 'bank'), go: R('finance', 'bank') },
      { label: 'VAT return laid out like the FTA VAT 201', done: seen('finance', 'vat'), go: R('finance', 'vat') },
      { label: 'Profit & Loss and Balance Sheet from the same postings', done: seen('finance', 'financial-statements') || (seen('finance', 'pnl') && seen('finance', 'balance-sheet')), go: R('finance', 'pnl') },
    ] },
    { id: 'tax', title: 'UAE tax', minutes: 4, steps: [
      { label: 'Take a post-dated cheque from a customer', done: grew('pdcs'), go: R('finance', 'cheques') },
      { label: 'Deposit a cheque on its date, then mark it cleared or returned', done: grew('pdcMoves') && now.pdcMoves - base.pdcMoves > now.pdcs - base.pdcs, go: R('finance', 'cheques') },
      { label: 'Statement of account: print it or email it', done: seen('finance', 'statements'), go: R('finance', 'statements') },
      { label: 'VAT 201: reverse charge on imports, the filed quarter is locked, FTA audit file', done: seen('finance', 'vat'), go: R('finance', 'vat') },
      { label: 'Corporate tax: 9% above AED 375,000, book the provision', done: seen('finance', 'corporate-tax'), go: R('finance', 'corporate-tax') },
      { label: 'Opening balances for a company moving from another system', done: grew('openings') || seen('finance', 'opening'), go: R('finance', 'opening') },
    ] },
    { id: 'control', title: 'Financial control', minutes: 4, steps: [
      { label: 'Profit and loss for each branch (cost centres)', done: seen('finance', 'cost-centres'), go: R('finance', 'cost-centres') },
      { label: 'Budget vs actual: spot the account over budget, change a budget', done: now.budgets !== base.budgets || seen('finance', 'budgets'), go: R('finance', 'budgets') },
      { label: 'Fixed assets: post a month of depreciation or dispose of one', done: now.deps > base.deps || grew('assets'), go: R('finance', 'assets') },
      { label: 'Expense claim: submit, approve, reimburse', done: now.claimsDecided > base.claimsDecided, go: R('hr', 'claims') },
      { label: 'Period close: checklist, then lock the month', done: seen('finance', 'period-close'), go: R('finance', 'period-close') },
      { label: 'Pay a yuan bill at today\'s rate: see the exchange gain or loss', done: grew('fxPays'), go: R('finance', 'currencies') },
      { label: 'Group companies: consolidated P&L with inter-company eliminated', done: seen('finance', 'group'), go: R('finance', 'group') },
      { label: 'Charge another group company: invoice and matching bill in one step', done: grew('ics'), go: R('finance', 'group') },
      { label: 'Revalue open foreign balances at month end', done: grew('revals') || seen('finance', 'fx-revaluation'), go: R('finance', 'fx-revaluation') },
    ] },
    { id: 'make', title: 'Make and assemble', minutes: 3, steps: [
      { label: 'Bill of materials: what a wired board is made of and what it costs', done: seen('manufacturing', 'boms') || grew('boms'), go: R('manufacturing', 'boms') },
      { label: 'Work order short of materials: request them in one click', done: grew('mrs'), go: R('manufacturing', 'work-orders') },
      { label: 'Book production with a quality check', done: grew('runs'), go: R('manufacturing', 'work-orders') },
      { label: 'Production plan: needs of all open orders against stock', done: seen('manufacturing', 'plan'), go: R('manufacturing', 'plan') },
    ] },
    { id: 'customize', title: 'Fit it to your business', minutes: 3, steps: [
      { label: 'Add your own field to customers, items or orders', done: grew('cfs'), go: R('settings', 'custom-fields') },
      { label: 'Fill it in on a record; it shows as a list column too', done: grew('cfVals'), go: R('crm', 'customers') },
      { label: 'Workflow builder: stages, approver roles, from what amount', done: grew('wfs') || seen('settings', 'workflows'), go: R('settings', 'workflows') },
      { label: 'Approve the big sales order as Finance, then as Owner', done: grew('wfActs'), go: R('settings', 'workflows') },
      { label: 'API: create a key, then call it in the explorer', done: grew('apiKeys'), go: R('settings', 'api') },
    ] },
    { id: 'projects', title: 'Projects and service', minutes: 4, steps: [
      { label: 'Estimate a job from its BOQ: build-up, subcontract bids, margin', done: grew('estimates') || seen('projects', 'estimates'), go: R('projects', 'estimates') },
      { label: 'Projects home: open jobs, hours to bill, service calls', done: seen('projects', 'home'), go: R('projects', 'home') },
      { label: 'Open a project: cost, budget used, margin', done: seen('projects', 'list'), go: R('projects', 'list') },
      { label: 'Log time against a task', done: grew('time'), go: R('projects', 'timesheets') },
      { label: 'Invoice the unbilled hours or a contract stage', done: grew('projInv'), go: R('projects', 'list') },
      { label: 'Service call: check the warranty by serial number, book a visit, resolve it', done: grew('calls') || grew('resolved'), go: R('projects', 'service') },
      { label: 'Shift roster: change a shift, copy the week', done: seen('hr', 'shifts'), go: R('hr', 'shifts') },
    ] },
    { id: 'people', title: 'People', minutes: 3, steps: [
      { label: 'HR home: headcount, payroll, expiring documents', done: seen('hr', 'home'), go: R('hr', 'home') },
      { label: 'Visas and Emirates IDs that expire soon', done: seen('hr', 'documents'), go: R('hr', 'documents') },
      { label: 'Approve a leave request', done: now.leavesDecided > base.leavesDecided, go: R('hr', 'leave') },
      { label: 'Run payroll; Finance approves and pays by WPS', done: grew('payrolls') || now.payrollsPaid > base.payrollsPaid, go: R('hr', 'payroll') },
      { label: 'End of service gratuity per employee', done: seen('hr', 'gratuity'), go: R('hr', 'gratuity') },
    ] },
    { id: 'reports', title: 'Reports & setup', minutes: 4, steps: [
      { label: 'Report library: every report by business question', done: seen('reports', 'report-hub') || seen('reports', 'library'), go: R('reports', 'report-hub') },
      { label: 'Open any list as a report: columns, filters, group, chart', done: seen('reports', 'builder'), go: R('crm', 'customers') },
      { label: 'Save a report for the whole company', done: grew('reports'), go: R('reports', 'builder') },
      { label: 'Approvals inbox and the audit log', done: seen('reports', 'approvals') && seen('settings', 'audit'), go: R('reports', 'approvals') },
      { label: 'Industries and edition: switch screens on and off', done: seen('settings', 'company'), go: R('settings', 'company') },
      { label: 'Edit menu: hide what this user does not need', done: (prefs.hiddenPages ?? []).length > 0 || prefs.hidden.length > 0, go: undefined },
      { label: 'Arabic, right to left', done: !!demoProgress.arabic, go: undefined },
    ] },
  ]
  // the presenter can only run scripts whose screens this company and role can open
  const usable = scripts.filter(s => s.steps.some(st => !st.go || (available(st.go.module) && (st.go.module === 'reports' || st.go.module === 'settings' || can(st.go.module, 'view')))))
  useEffect(() => { if (prefs.lang === 'ar') app.markDemo('arabic') }, [prefs.lang, app])
  if (!prefs.demoGuide) return null
  const walk = usable.filter(s => s.id !== 'start')
  const all = walk.flatMap(s => s.steps)
  const cur = walk.find(s => s.id === tab) ?? walk[0]
  const startSteps = scripts[0].steps, startDone = startSteps.filter(x => x.done).length, startLeft = startDone < startSteps.length
  // the button's name is the words and counter on it; what the counter means is its description (QA-A11Y-003)
  const label = t('Client Demo'), count = `${startDone}/${startSteps.length}`
  const about = tf('Three steps, with the full walkthrough behind them. {done} of {total} start steps done.', { done: startDone, total: startSteps.length })
  const go = (r?: Route) => { if (r) navigate(r) }
  const stepList = (id: string, steps: Step[]) => <ol>{steps.map((s, i) => {
    const here = s.go && route.module === s.go.module && (route.page ?? '') === (s.go.page ?? '')
    return <li key={i} className={s.done ? 'done' : ''}><span className="tick">{s.done ? <Check size={13} /> : i + 1}</span><span className="demo-step">{s.label}</span>
      {s.go && !here && <button className="icon-btn demo-go" aria-label={`Go: ${s.label}`} title="Take me there" onClick={() => go(s.go)} data-testid={`demo-go-${id}-${i}`}><ArrowRight size={14} /></button>}</li>
  })}</ol>
  return (
    <div className={cx('demo-guide', nav && 'in-nav', open && 'open')}>
      {open && (
        <div className="demo-card" role="dialog" aria-label={full ? 'Full walkthrough' : 'Client Demo'} data-testid="demo-card">
          {!full ? <>
            <div className="demo-head"><b>{t('Client Demo')} · 3 minutes</b><button className="icon-btn" onClick={() => setOpen(false)} aria-label="Close Client Demo"><X size={16} /></button></div>
            <p className="small muted demo-intro">Three steps that show the whole idea. Click an arrow to go there.</p>
            {stepList('start', startSteps)}
            <div className="demo-foot">
              <button className="link small" onClick={() => setFull(true)} data-testid="demo-full">Full walkthrough ({all.length} steps)</button>
              <button className="link small" onClick={() => app.signOut()} data-testid="demo-back-start">Back to start</button>
              <button className="link small" onClick={() => setPrefs(p => ({ ...p, demoGuide: false }))}>Hide</button></div>
          </> : <>
            <div className="demo-head"><button className="link small" onClick={() => setFull(false)} data-testid="demo-back-short">← {t('Client Demo')}</button><b>Full walkthrough · {walk.reduce((s, x) => s + x.minutes, 0)} min</b><button className="icon-btn" onClick={() => setOpen(false)} aria-label="Close walkthrough"><X size={16} /></button></div>
            <div className="demo-tabs" role="tablist">
              {walk.map(s => { const d = s.steps.filter(x => x.done).length; return (
                <button key={s.id} role="tab" aria-selected={cur.id === s.id} className={cx('demo-tab', cur.id === s.id && 'on', d === s.steps.length && 'all')} onClick={() => setTab(s.id)} data-testid={`demo-tab-${s.id}`}>
                  {s.title} <span>{d}/{s.steps.length}</span></button>) })}
            </div>
            {stepList(cur.id, cur.steps)}
            <div className="demo-foot"><span className="muted small">{cur.id === 'stock' ? 'Sample barcode 100002 (LED-12)' : `${cur.minutes} minutes`}</span>
              <button className="link small" onClick={() => { try { ss.remove(KEY) } catch { /* ignore */ } navigate({ module: 'settings', page: 'demo' }) }}>Reset demo…</button>
              <button className="link small" onClick={() => app.signOut()}>Back to start</button></div>
          </>}
        </div>
      )}
      {(!open || nav) && (
        nav ? <button className={cx('tn-btn demo-nav', startLeft && 'pending')} onClick={() => setOpen(true)} aria-label={`${label} ${count}`} title={about} data-testid="demo-guide"><ListChecks size={15} /> <span className="dn-label">{label}</span> <span className="demo-n">{count}</span></button>
          : <button className="demo-pill" onClick={() => setOpen(true)} aria-label={`${label} ${count}`} title={about} data-testid="demo-guide"><ListChecks size={15} />{!collapsed && <><span className="dp-label"> {label}</span> <span className="demo-n">{count}</span></>}</button>
      )}
    </div>
  )
}
