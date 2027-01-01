import { useLineUndo } from '../lib/lineUndo'
import { itemWords } from '../lib/itemFacts'
import { WithTax } from '../components/LinePrice'
import { useItemRate } from '../lib/priceTax'
import { useMemo, useState, useRef } from 'react'
import { MasterSelect } from '../components/MasterSelect'
import { ArrowDown, ArrowUp, CalendarClock, CalendarRange, HandCoins, Landmark, ListChecks, Pause, Pencil, Play, Plus, Repeat, SkipForward, Trash2, Undo2, Wallet } from 'lucide-react'
import { t as tx, tf, tCount, tAttr } from '../lib/i18n'
import { useApp } from '../lib/store'
import { rateOf, useTaxCodes } from '../lib/taxCodes'
import { FREQUENCIES, applyAdvance, bankRules, invoicesForAdvance, isDue, moveRule, recurAmount, recurParty, recurring, refundAdvance, retApplied, retLeft, retRefunded, retainers, receiveAdvance, ruleFor, runDue, runNow, saveRecurring, saveRule, setRecurStatus, skipNext, toggleRule, upcoming, schedule, type Frequency, type RecurKind, type RecurLine, type RuleDirection } from '../lib/books'
import { invoiceBalance } from '../lib/engine'
import { bankRuleOnServer, moveBankRuleOnServer, toggleBankRuleOnServer, partyAdvanceOnServer, applyPartyAdvanceOnServer, refundCustomerAdvanceOnServer, recurringOnServer, runRecurringOnServer, recurringStatusOnServer, skipRecurringOnServer } from '../lib/server'
import { useRun } from '../lib/useRun'
import { DataTable } from '../components/DataTable'
import { Btn, PageHeader, Section, Badge, Field, FormCtl, StatusBadge } from '../components/ui'
import { AdvancePrint, DepositUses } from '../drawers/Deposit'
import { depositStatus } from '../lib/deposits'
import { Kpi } from '../components/Kpi'
import { fmtAED, fmtDate, today } from '../lib/util'
import { fmtFx } from '../lib/currency'
import { PartyRating } from '../drawers/PartyRating'

const KIND_LABEL: Record<RecurKind, string> = { invoice: 'Sales invoice', bill: 'Supplier bill', journal: 'Journal' }
const stTone = (s: string) => (s === 'Active' ? 'green' : s === 'Paused' ? 'amber' : 'neutral') as 'green' | 'amber' | 'neutral'

/* ================= Finance › Recurring Transactions ================= */
export function RecurringPage() {
  const { idx, act, user, busy, can, openDrawer, server, serverAct } = useApp()
  const d = idx.data
  const T = today()
  // a journal line's VAT is in what each run posts (client notes 17 Dec)
  const taxCodes = useTaxCodes()
  const vatRate = (code: string) => taxCodes?.find(c => c.code === code)?.kind === 'reverse' ? 0 : rateOf(taxCodes, code) ?? 0
  const list = [...recurring(d)].sort((a, b) => (a.status === 'Ended' ? 1 : 0) - (b.status === 'Ended' ? 1 : 0) || a.nextRun.localeCompare(b.nextRun))
  const due = list.filter(r => isDue(r, T))
  const canPost = can('finance', 'post')
  const [sel, setSel] = useState<string | null>(null)
  const [form, setForm] = useState<null | { id?: string }>(null)
  const r = list.find(x => x.id === sel)
  // on the server each step posts there (the documents are real invoices, bills and journals); the demo keeps them in the browser
  const made = (r: { made: { docNo: string; waiting?: string }[] }) => { const w = r.made.filter(x => x.waiting), n = r.made.length - w.length
    return [...(n || !w.length ? [`${n} document${n === 1 ? '' : 's'} created.`] : []), ...(w.length ? [`${w.map(x => x.docNo).join(', ')} made as ${w.length === 1 ? 'a draft' : 'drafts'} and sent for approval. Nothing is posted until ${w.length === 1 ? 'it is' : 'they are'} approved.`] : [])].join(' ') }
  const runAllDue = () => server ? void serverAct(() => runRecurringOnServer(), made) : act(dd => { runDue(dd, user.id) }, () => `${due.length} due profile${due.length > 1 ? 's' : ''} run: documents created.`)
  const runOneDue = (id: string) => server ? void serverAct(() => runRecurringOnServer(id, 'due'), made) : act(dd => { runDue(dd, user.id, T, id) }, 'Created for every date that was due.')
  const runEarly = (id: string) => server ? void serverAct(() => runRecurringOnServer(id, 'now'), r => r.made.some(x => x.waiting) ? made(r) : 'Next one created early, dated today.') : act(dd => { runNow(dd, id, user.id) }, 'Next one created early, dated today.')
  const skip = (id: string) => server ? void serverAct(() => skipRecurringOnServer(id), 'Next date skipped.') : act(dd => skipNext(dd, id, user.id), 'Next date skipped.')
  const status = (id: string, st: 'Active' | 'Paused' | 'Ended', ok: string) => server ? void serverAct(() => recurringStatusOnServer(id, st), ok) : act(dd => setRecurStatus(dd, id, st, user.id), ok)
  const openDoc = (kind: RecurKind, id: string) => openDrawer(kind === 'invoice' ? { kind: 'invoice', id } : kind === 'bill' ? { kind: 'bill', id } : { kind: 'journal', id })
  const monthly = list.filter(x => x.status === 'Active').reduce((s, x) => s + recurAmount(d, x, vatRate) * (x.frequency === 'Weekly' ? 52 / 12 : x.frequency === 'Monthly' ? 1 : x.frequency === 'Quarterly' ? 1 / 3 : x.frequency === 'Half-yearly' ? 1 / 6 : 1 / 12), 0)
  const inMonthly = list.filter(x => x.status === 'Active' && x.kind === 'invoice').reduce((s, x) => s + recurAmount(d, x, vatRate) * (x.frequency === 'Weekly' ? 52 / 12 : x.frequency === 'Monthly' ? 1 : x.frequency === 'Quarterly' ? 1 / 3 : x.frequency === 'Half-yearly' ? 1 / 6 : 1 / 12), 0)

  return (
    <div>
      <PageHeader title="Recurring Transactions" subtitle={<span className="muted">{tx('Invoices, bills and journals that repeat on a schedule: rent, maintenance contracts (AMC), subscriptions, monthly accruals. Set them up once; each one is created on its date with the period in the description, and never twice for the same date.')}</span>}
        actions={canPost ? <>{due.length > 0 && <Btn variant="primary" disabled={busy} icon={<Play size={16} />} onClick={runAllDue} data-testid="rec-run-due">{tf('Create {n} due now', { n: due.length })}</Btn>}
          <Btn variant={due.length ? 'default' : 'primary'} icon={<Plus size={16} />} onClick={() => { setForm({}); setSel(null) }} data-testid="rec-new">New recurring profile</Btn></> : undefined} />
      <div className="kpis kpis-4">
        <Kpi icon={<CalendarClock size={18} />} label="Due now" value={String(due.length)} sub={due.length ? due.map(x => x.name).slice(0, 2).join(', ') : 'nothing waiting'} tone={due.length ? 'amber' : 'green'} testid="rec-due" />
        <Kpi icon={<Repeat size={18} />} label="Active profiles" value={String(list.filter(x => x.status === 'Active').length)} sub={tf('{n} paused, {m} ended', { n: list.filter(x => x.status === 'Paused').length, m: list.filter(x => x.status === 'Ended').length })} />
        <Kpi icon={<Wallet size={18} />} label="Billed each month" value={fmtAED(inMonthly)} sub="recurring invoices, with VAT" tone="green" />
        <Kpi icon={<CalendarRange size={18} />} label="All profiles, per month" value={fmtAED(monthly)} sub="invoices, bills and journals" />
      </div>

      {form && <RecurringForm id={form.id} onClose={() => setForm(null)} onSaved={id => { setForm(null); setSel(id) }} />}

      {r && !form && <Section del={canPost ? { type: 'recurring', id: r.id, onDeleted: () => setSel(null) } : undefined} edit={canPost && <Btn icon={<Pencil size={15} />} disabled={busy} onClick={() => setForm({ id: r.id })} data-testid="rec-edit">Edit</Btn>} title={<>{r.no} · {r.name} <Badge tone={stTone(r.status)}>{r.status}</Badge> {isDue(r, T) && <Badge tone="amber">Due</Badge>}</>} actions={<Btn onClick={() => setSel(null)}>Close</Btn>}>
        <div data-testid="rec-detail">
          <div className="kv-grid">
            <div><span className="muted small">{tx('Creates')}</span><b>{tx(KIND_LABEL[r.kind])}</b></div>
            <div><span className="muted small">{tx(r.kind === 'invoice' ? 'Customer' : r.kind === 'bill' ? 'Supplier' : 'Posting')}</span><b>{recurParty(d, r)}</b></div>
            <div><span className="muted small">{tx('Repeats')}</span><b>{tx(r.frequency)}, {r.end ? tf('from {a} to {b}', { a: fmtDate(r.start), b: fmtDate(r.end) }) : tf('from {a}, no end date', { a: fmtDate(r.start) })}</b></div>
            <div><span className="muted small">{tx('Each time')}</span><b>{fmtAED(recurAmount(d, r, vatRate))}</b>{r.fx && <span className="muted small" data-testid="rec-fx"> {fmtFx(recurAmount(d, { ...r, fx: undefined }, vatRate), r.fx.currency)} · {tx('at the rate of the day it is made')}</span>}</div>
          </div>
          {r.kind === 'invoice' && <DataTable compact cols={[{ key: 'description', label: 'Line' }, { key: 'qty', label: 'Qty', type: 'num' }, { key: 'price', label: 'Price', type: 'aed' }, { key: 'amt', label: 'Amount', type: 'aed', total: true }]} rows={(r.lines ?? []).map((l, i) => ({ _id: String(i), ...l, amt: l.qty * l.price }))} />}
          {r.kind === 'bill' && <p className="small">Booked to <b>{r.account} {d.accounts.find(a => a.code === r.account)?.name}</b> · {fmtAED(r.net ?? 0)} before VAT · supplier reference <b>{r.supplierRef || r.no}/YYYY-MM</b></p>}
          {r.kind === 'journal' && <DataTable compact phoneStack cols={[{ key: 'acc', label: 'Account' }, ...(['debit', 'credit'] as const).map(k => r.fx ? { key: k, label: `${tx(k === 'debit' ? 'Debit' : 'Credit')} (${r.fx.currency})`, type: 'num' as const, render: (x: Record<string, unknown>) => x[k] ? fmtFx(Number(x[k]), r.fx!.currency) : '' } : { key: k, label: k === 'debit' ? 'Debit' : 'Credit', type: 'aed' as const, total: true })]} rows={(r.journal ?? []).map((l, i) => ({ _id: String(i), acc: `${l.account} ${d.accounts.find(a => a.code === l.account)?.name ?? ''}`, debit: l.debit, credit: l.credit }))} />}
          <h4>{tx('Next dates')}</h4>
          <p data-testid="rec-upcoming">{upcoming(r).length ? upcoming(r).map(x => <Badge key={x} tone={x <= T ? 'amber' : 'blue'}>{fmtDate(x)}</Badge>) : <span className="muted">{tx('No more dates: the profile has ended.')}</span>}</p>
          {/* client notes 17 Dec (6.5): every date from the first to the end date, not only the next few */}
          {(() => { const sc = schedule(r, T); const tone = { made: 'green', waiting: 'amber', skipped: 'neutral', due: 'amber', upcoming: 'blue', stopped: 'neutral' } as const; const word = { made: 'made', waiting: 'waiting for approval', skipped: 'skipped', due: 'due', upcoming: 'to come', stopped: 'stopped' } as const
            return <div data-testid="rec-schedule"><h4>{sc.endless ? `Schedule (no end date: the next ${sc.rows.filter(x => x.state !== 'made' && x.state !== 'waiting' && x.state !== 'skipped').length} shown)` : `Whole schedule to ${fmtDate(r.end!)} (${sc.rows.length + sc.more} dates)`}</h4>
              <p className="rec-schedule">{sc.rows.map(x => <span key={x.date} data-testid={`rec-sched-${x.date}`} data-state={x.state}><Badge tone={tone[x.state]}>{fmtDate(x.date)} · {word[x.state]}{x.docNo ? ` · ${x.docNo}` : ''}</Badge></span>)}{sc.more ? <span className="muted small"> and {sc.more} more</span> : null}</p></div> })()}
          {canPost && <div className="inline-form">
            {isDue(r, T) && <Btn variant="primary" disabled={busy} icon={<Play size={14} />} onClick={() => runOneDue(r.id)} data-testid="rec-run-one">Create what is due</Btn>}
            {r.status === 'Active' && !isDue(r, T) && <Btn disabled={busy} icon={<Play size={14} />} onClick={() => runEarly(r.id)} data-testid="rec-run-now">Create next one now</Btn>}
            {r.status !== 'Ended' && <Btn disabled={busy} icon={<SkipForward size={14} />} onClick={() => skip(r.id)} data-testid="rec-skip">Skip {fmtDate(r.nextRun)}</Btn>}
            {r.status === 'Active' && <Btn disabled={busy} icon={<Pause size={14} />} onClick={() => status(r.id, 'Paused', 'Paused. Nothing is created until you resume it.')} data-testid="rec-pause">Pause</Btn>}
            {r.status === 'Paused' && <Btn disabled={busy} icon={<Play size={14} />} onClick={() => status(r.id, 'Active', 'Resumed.')} data-testid="rec-resume">Resume</Btn>}
            {r.status !== 'Ended' && <Btn variant="ghost" disabled={busy} onClick={() => status(r.id, 'Ended', 'Stopped. Documents already created stay as they are.')} data-testid="rec-stop">Stop for good</Btn>}
          </div>}
          {!!r.waiting?.length && <div className="callout" data-testid="rec-waiting"><b>{tx('Made as drafts, not posted yet:')}</b> {r.waiting.map(w => <span key={w.draftId} className="rec-wait"><button type="button" className="link" onClick={() => openDrawer({ kind: 'posting-draft', id: w.draftId })} data-testid={`rec-wait-${w.draftNo}`}>{w.draftNo}</button> <span className="muted">{tf('for {d}', { d: fmtDate(w.date) })}</span> </span>)}</div>}
          <h4>Created so far ({r.created.length})</h4>
          <DataTable compact cols={[{ key: 'date', label: 'For date', type: 'date' }, { key: 'docNo', label: 'Document', render: x => <button className="link" onClick={() => openDoc(r.kind, String(x.docId))}>{String(x.docNo)}</button> }, { key: 'total', label: 'Amount', type: 'aed', total: true }]}
            rows={[...r.created].reverse().map(c => ({ _id: c.docId, ...c }))} empty="Nothing created yet. The first one is created on its date." />
        </div>
      </Section>}

      <Section title="Profiles">
        <div data-testid="rec-list"><DataTable tools cols={[
          { key: 'no', label: 'Profile' }, { key: 'name', label: 'Name' }, { key: 'kind', label: 'Creates' }, { key: 'party', label: 'Customer / supplier' },
          { key: 'freq', label: 'Repeats' }, { key: 'next', label: 'Next date', render: x => x.status === 'Ended' ? <span className="muted">—</span> : <span>{fmtDate(String(x.next))} {x.due ? <Badge tone="amber">Due</Badge> : null}</span> },
          { key: 'amount', label: 'Each time', type: 'aed' }, { key: 'made', label: 'Created', type: 'num' }, { key: 'status', label: 'Status', render: x => <Badge tone={stTone(String(x.status))}>{String(x.status)}</Badge> },
        ]} rows={list.map(x => ({ _id: x.id, no: x.no, name: x.name, kind: KIND_LABEL[x.kind], party: recurParty(d, x), freq: x.frequency, next: x.nextRun, due: isDue(x, T), amount: recurAmount(d, x, vatRate), made: x.created.length, status: x.status }))}
          onRowClick={x => { setSel(String(x._id)); setForm(null) }} rowName={x => String(x.no)} empty="No recurring profiles yet. Click New recurring profile to set up rent, a maintenance contract or a monthly accrual." /></div>
      </Section>
    </div>
  )
}

function RecurringForm({ id, onClose, onSaved }: { id?: string; onClose: () => void; onSaved: (id: string) => void }) {
  const { idx, act, user, busy, server, serverAct, prefs, branchesAllowed } = useApp()
  const d = idx.data
  const ex = recurring(d).find(x => x.id === id)
  const [kind, setKind] = useState<RecurKind>(ex?.kind ?? 'invoice')
  const [f, setF] = useState({ name: ex?.name ?? '', frequency: (ex?.frequency ?? 'Monthly') as Frequency, start: ex?.start ?? today(), end: ex?.end ?? '', memo: ex?.memo ?? '',
    customerId: ex?.customerId ?? d.customers.find(c => !c.internal && c.id !== 'c-walkin')?.id ?? '', supplierId: ex?.supplierId ?? d.suppliers.find(s => !s.internal)?.id ?? '',
    account: ex?.account ?? '6100', net: String(ex?.net ?? ''), supplierRef: ex?.supplierRef ?? '' })
  const [lines, setLines] = useState<RecurLine[]>(ex?.lines ?? [{ description: '', qty: 1, price: 0 }])
  const rateFor = useItemRate('sell', f.customerId)
  const [jl, setJl] = useState<{ account: string; debit: number; credit: number }[]>(ex?.journal ?? [{ account: '6700', debit: 0, credit: 0 }, { account: '1450', debit: 0, credit: 0 }])
  const lineGrid = useRef<HTMLTableElement>(null), jlGrid = useRef<HTMLTableElement>(null); useLineUndo(lines, setLines, lineGrid); useLineUndo(jl, setJl, jlGrid)
  const set = (k: keyof typeof f, v: string) => setF({ ...f, [k]: v })
  // client notes 17 Dec (6.5): with an end date the preview lists every date up to it (12 monthly dates for a year)
  const prev = upcoming({ nextRun: ex?.created.length ? ex.nextRun : f.start, frequency: f.frequency, end: f.end || undefined, status: 'Active' }, f.end ? 120 : 5)
  // on the server a profile belongs to a branch (its documents post there) and each invoice line is billed as an item or service
  const myBranches = d.branches.filter(b => branchesAllowed === 'all' || branchesAllowed.includes(b.id))
  const [branchId, setBranchId] = useState(ex?.branchId ?? (prefs.branch !== 'all' ? prefs.branch : myBranches[0]?.id ?? ''))
  const sellable = d.items.filter(i => !i.hasVariants)
  const save = () => {
    const input = { id, name: f.name, kind, frequency: f.frequency, start: f.start, end: f.end || undefined, memo: f.memo, customerId: f.customerId, lines, supplierId: f.supplierId, account: f.account, net: Number(f.net), supplierRef: f.supplierRef, journal: jl, ...(kind === 'journal' && ex?.fx ? { fx: ex.fx } : {}) }
    if (server) { void serverAct(() => recurringOnServer(id, { ...input, branchId }), id ? 'Profile saved.' : 'Recurring profile created. It runs on each date from the first one.').then(r => { if (r) onSaved(r.id) }); return }
    let nid = ''; if (act(dd => { nid = saveRecurring(dd, input, user.id).id }, id ? 'Profile saved.' : 'Recurring profile created. It runs on each date from the first one.')) onSaved(nid)
  }
  const accs = d.accounts.filter(a => !a.bank)
  return (
    <Section title={id ? `Edit ${ex?.no}` : 'New recurring profile'} actions={<Btn onClick={onClose}>Cancel</Btn>}>
      <div data-testid="rec-form">
        {!id && <div className="seg" role="tablist" aria-label={tAttr('What it creates')}>{(['invoice', 'bill', 'journal'] as RecurKind[]).map(k => <button key={k} role="tab" aria-selected={kind === k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)} data-testid={`rec-kind-${k}`}>{KIND_LABEL[k]}</button>)}</div>}
        <div className="form-grid">
          <Field label="Name"><input value={f.name} onChange={e => set('name', e.target.value)} placeholder={kind === 'invoice' ? 'e.g. AMC: Corniche Facilities' : kind === 'bill' ? 'e.g. Warehouse rent' : 'e.g. Insurance released monthly'} data-testid="rec-name" /></Field>
          <Field label="Repeats"><select value={f.frequency} onChange={e => set('frequency', e.target.value)} data-testid="rec-freq">{FREQUENCIES.map(x => <option key={x}>{x}</option>)}</select></Field>
          <Field label="First date"><input type="date" value={f.start} onChange={e => set('start', e.target.value)} data-testid="rec-start" /></Field>
          <Field label="End date (optional)" hint="Leave empty to repeat until you stop it"><input type="date" value={f.end} onChange={e => set('end', e.target.value)} data-testid="rec-end" /></Field>
          {server && myBranches.length > 1 && <Field label="Branch"><MasterSelect kind="branch" newOnServer value={branchId} onChange={v => setBranchId(v)} testid="rec-branch">{myBranches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</MasterSelect></Field>}
          {kind === 'invoice' && <Field label="Customer"><MasterSelect kind="customer" newOnServer value={f.customerId} onChange={v => set('customerId', v)} testid="rec-customer">{d.customers.filter(c => !c.internal && c.id !== 'c-walkin').map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</MasterSelect></Field>}
          {kind === 'bill' && <>
            <Field label="Supplier"><MasterSelect kind="supplier" newOnServer value={f.supplierId} onChange={v => set('supplierId', v)} testid="rec-supplier">{d.suppliers.filter(s => !s.internal).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</MasterSelect>{f.supplierId && <PartyRating type="suppliers" id={f.supplierId} />}</Field>
            <Field label="Expense account"><MasterSelect kind="account" accountType="Expense" newOnServer value={f.account} onChange={v => set('account', v)} testid="rec-account">{accs.filter(a => a.type === 'Expense' || a.type === 'Asset').map(a => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</MasterSelect></Field>
            <Field label="Amount before VAT (AED)" hint="5% VAT is added, unless the supplier is overseas"><input inputMode="decimal" value={f.net} onChange={e => set('net', e.target.value)} data-testid="rec-net" /></Field>
            <Field label="Supplier reference" hint="The month is added: RENT-AQZ/2026-12"><input value={f.supplierRef} onChange={e => set('supplierRef', e.target.value)} placeholder="e.g. RENT-AQZ" data-testid="rec-ref" /></Field>
          </>}
          {kind === 'journal' && <Field label="Description" wide><input value={f.memo} onChange={e => set('memo', e.target.value)} placeholder={tAttr('e.g. Monthly share of the annual insurance premium')} /></Field>}
        </div>
        {kind === 'invoice' && <table className="dt line-table" data-grid-keys="" data-grid="rec-lines" ref={lineGrid} data-testid="rec-lines"><thead><tr>{server && <th>{tx('Item or service')}</th>}{server && <th className="lc-brand">{tx('Brand')}</th>}<th>{tx('What is billed')}</th><th className="num">{tx('Qty')}</th><th className="num">{tx('Price (AED)')}</th><th className="num">{tx('With tax')}</th><th className="num">{tx('Amount')}</th><th aria-label={tAttr('Remove')} /></tr></thead><tbody>
          {lines.map((l, i) => <tr key={i}>
            {server && <td><MasterSelect kind="item" newOnServer noOpen value={l.sku ?? ''} onChange={v => { const it = d.items.find(x => x.sku === v); setLines(ls => ls.map((x, j) => j === i ? { ...x, sku: v, description: x.description || it?.description || it?.name || '', price: x.price || it?.price || 0 } : x)) }} testid={`rec-item-${i}`}><option value="">{tx('Choose…')}</option>{sellable.map(it => <option key={it.sku} value={it.sku}>{it.sku} · {it.name}</option>)}</MasterSelect></td>}{server && <td className="lc-brand" data-testid={l.sku ? `item-brand-${l.sku}` : undefined}>{l.sku ? itemWords(d.items.find(x => x.sku === l.sku)).brand : ''}</td>}
            <td><input value={l.description} onChange={e => setLines(ls => ls.map((x, j) => j === i ? { ...x, description: e.target.value } : x))} placeholder={tAttr('e.g. Monthly maintenance visit')} aria-label={`Line ${i + 1}`} data-testid={`rec-line-${i}`} style={{ width: '100%' }} /></td>
            <td className="num"><input type="number" min={0} className="amt" value={l.qty} onChange={e => setLines(ls => ls.map((x, j) => j === i ? { ...x, qty: Number(e.target.value) } : x))} aria-label={`Quantity ${i + 1}`} /></td>
            <td className="num"><input type="number" min={0} step={0.01} className="amt" value={l.price || ''} onChange={e => setLines(ls => ls.map((x, j) => j === i ? { ...x, price: Number(e.target.value) } : x))} aria-label={`Price ${i + 1}`} data-testid={`rec-price-${i}`} /></td><td className="num lc-incl"><WithTax bare sku={l.sku || String(i + 1)} excl={l.price || undefined} rate={rateFor(l.sku ?? '')} onExcl={v => setLines(ls => ls.map((x, j) => j === i ? { ...x, price: v } : x))} testid={`rec-price-tax-${i}`} /></td>
            <td className="num">{fmtAED(l.qty * l.price)}</td>
            <td className="lc-remove">{lines.length > 1 && <button className="link small" onClick={() => setLines(ls => ls.filter((_, j) => j !== i))} aria-label={tAttr('Remove line')}><Trash2 size={14} /></button>}</td>
          </tr>)}
          <tr><td colSpan={server ? 8 : 6}><button className="link small" data-grid-add="rec-lines" onClick={() => setLines([...lines, { description: '', qty: 1, price: 0 }])}>{tx('+ Add line')}</button></td></tr>
        </tbody></table>}
        {kind === 'journal' && <table className="dt line-table" data-grid-keys="" data-grid="rec-journal" ref={jlGrid} data-testid="rec-journal"><thead><tr><th>{tx('Account')}</th><th className="num">Debit{ex?.fx ? ` (${ex.fx.currency})` : ''}</th><th className="num">Credit{ex?.fx ? ` (${ex.fx.currency})` : ''}</th></tr></thead><tbody>
          {jl.map((l, i) => <tr key={i}>
            <td><MasterSelect kind="account" newOnServer value={l.account} onChange={v => setJl(ls => ls.map((x, j) => j === i ? { ...x, account: v } : x))} aria-label={`Account ${i + 1}`}>{d.accounts.map(a => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</MasterSelect></td>
            <td className="num"><input type="number" min={0} className="amt" value={l.debit || ''} onChange={e => setJl(ls => ls.map((x, j) => j === i ? { ...x, debit: Number(e.target.value) } : x))} aria-label={`Debit ${i + 1}`} data-testid={`rec-dr-${i}`} /></td>
            <td className="num"><input type="number" min={0} className="amt" value={l.credit || ''} onChange={e => setJl(ls => ls.map((x, j) => j === i ? { ...x, credit: Number(e.target.value) } : x))} aria-label={`Credit ${i + 1}`} data-testid={`rec-cr-${i}`} /></td>
          </tr>)}
          <tr><td colSpan={3}><button className="link small" data-grid-add="rec-journal" onClick={() => setJl([...jl, { account: '6700', debit: 0, credit: 0 }])}>{tx('+ Add line')}</button></td></tr>
        </tbody></table>}
        <p className="small muted" data-testid="rec-preview">Runs on{f.end && prev.length ? ` (${prev.length} date${prev.length === 1 ? '' : 's'})` : ''}: {prev.map(x => fmtDate(x)).join(', ')}{(!f.end && prev.length === 5) || prev.length === 120 ? ' …' : ''}</p>
        <div className="inline-form"><Btn variant="primary" disabled={busy} onClick={save} data-testid="rec-save">{id ? 'Save profile' : 'Create profile'}</Btn></div>
      </div>
    </Section>
  )
}

/* ================= Finance › Customer Advances ================= */
export function CustomerAdvancesPage() {
  const { idx, act, user, busy, can, openDrawer, server, serverAct, prefs, branchesAllowed } = useApp()
  const d = idx.data
  const list = [...retainers(d)].sort((a, b) => b.date.localeCompare(a.date))
  const [sel, setSel] = useState<string | null>(list.find(a => retLeft(a) > 0)?.id ?? null)
  const [add, setAdd] = useState(false)
  const custs = d.customers.filter(c => !c.internal && c.id !== 'c-walkin')
  // on the server an advance not for an order needs its branch: the one in view, else the user's first
  const myBranches = d.branches.filter(b => branchesAllowed === 'all' || branchesAllowed.includes(b.id))
  const cadvBlank = () => ({ customerId: '', amount: '', bankAccount: '1110', ref: '', note: '', soId: '', branchId: prefs.branch !== 'all' ? prefs.branch : myBranches[0]?.id ?? '' })
  const [f, setF] = useState(cadvBlank)
  const received = (id: string) => { setAdd(false); setSel(id); setF({ ...f, amount: '', ref: '', note: '' }) }
  const receive = () => {
    if (server) { void serverAct(() => partyAdvanceOnServer('customer', { partyId: f.customerId, orderId: f.soId || undefined, branchId: f.branchId, amount: Number(f.amount), bankAccount: f.bankAccount, ref: f.ref, note: f.note }),
      r => `Advance ${r.docNo} received. It is held for the customer until their invoice.`).then(r => { if (r) received(r.id) }); return }
    let id = ''; if (act(dd => { id = receiveAdvance(dd, { customerId: f.customerId, amount: Number(f.amount), bankAccount: f.bankAccount, ref: f.ref, note: f.note, soId: f.soId }, user.id).id }, 'Advance received. It is held for the customer until their invoice.')) received(id)
  }
  const apply = (advId: string, invoiceId: string, amount: number) => server
    ? void serverAct(() => applyPartyAdvanceOnServer('customer', advId, invoiceId, amount), 'Advance applied. The invoice needs that much less.')
    : act(dd => { applyAdvance(dd, advId, invoiceId, amount, user.id) }, 'Advance applied. The invoice needs that much less.')
  const doRefund = (advId: string, r: { amount: string; reason: string }, bankAccount: string) => {
    if (server) { void serverAct(() => refundCustomerAdvanceOnServer(advId, { amount: Number(r.amount), reason: r.reason, bankAccount }), 'Refund recorded and paid from the bank.').then(x => { if (x) setRefund(null) }); return }
    if (act(dd => { refundAdvance(dd, advId, { amount: Number(r.amount), reason: r.reason, bankAccount }, user.id) }, 'Refund recorded and paid from the bank.')) setRefund(null)
  }
  const [amt, setAmt] = useState<Record<string, string>>({})
  const [refund, setRefund] = useState<{ amount: string; reason: string; bank?: string } | null>(null)
  const a = list.find(x => x.id === sel)
  // a credit from a credit note came in through no bank: Finance picks the account the refund is paid from
  const banks = d.accounts.filter(x => x.bank)
  const canPost = can('finance', 'post')
  const cust = (id: string) => d.customers.find(c => c.id === id)?.name ?? id
  const sos = d.salesOrders.filter(s => s.customerId === f.customerId && s.status !== 'Delivered' && s.status !== 'Cancelled')
  const unused = list.reduce((s, x) => s + retLeft(x), 0)
  return (
    <div>
      <PageHeader title="Customer Advances" subtitle={<span className="muted">{tx('Money a customer pays before the invoice: a deposit on an order, an advance on a project. It sits in 2170 Advances from Customers (it is owed back to them until invoiced), then is set against their invoices, or refunded if the order is cancelled.')}{server ? ` ${tx('Credit left from a credit note or a receipt above the invoices it paid is listed here too.')}` : ''}</span>}
        actions={canPost ? <Btn variant="primary" icon={<Plus size={16} />} onClick={() => setAdd(!add)} data-testid="cadv-new">Receive an advance</Btn> : undefined} />
      <div className="kpis kpis-4">
        <Kpi icon={<HandCoins size={18} />} label="Unused advances" value={fmtAED(unused)} sub={tCount(new Set(list.filter(x => retLeft(x) > 0).map(x => x.customerId)).size, 'customer', 'customers')} tone="amber" testid="cadv-unused" />
        <Kpi icon={<Wallet size={18} />} label="Received in advance" value={fmtAED(list.reduce((s, x) => s + x.amount, 0))} sub="all advances" />
        <Kpi icon={<ListChecks size={18} />} label="Applied to invoices" value={fmtAED(list.reduce((s, x) => s + retApplied(x), 0))} sub={tf('times applied: {n}', { n: list.reduce((s, x) => s + (x.uses ? x.uses.filter(u => u.kind === 'apply' && !u.releasedBy).length : x.applied.length), 0) })} tone="green" />
        <Kpi icon={<Undo2 size={18} />} label="Refunded" value={fmtAED(list.reduce((s, x) => s + retRefunded(x), 0))} sub={tf('refunds: {n}', { n: list.reduce((s, x) => s + x.refunds.length, 0) })} />
      </div>
      {add && <Section title="Receive an advance">
        <div className="form-grid" data-testid="cadv-form">
          <Field label="Customer"><MasterSelect kind="customer" newOnServer noOpen value={f.customerId} onChange={v => setF(x => ({ ...x, customerId: v, soId: '' }))} testid="cadv-customer"><option value="">{tx('Choose…')}</option>{custs.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</MasterSelect></Field>
          <Field label="For order (optional)"><select value={f.soId} onChange={e => setF({ ...f, soId: e.target.value })} data-testid="cadv-so"><option value="">{tx('General advance')}</option>{sos.map(s => <option key={s.id} value={s.id}>{s.no} · {s.status}</option>)}</select></Field>
          <Field label="Amount received (AED)"><input inputMode="decimal" value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} data-testid="cadv-amount" /></Field>
          {server && !f.soId && myBranches.length > 1 && <Field label="Branch"><MasterSelect kind="branch" newOnServer value={f.branchId} onChange={v => setF({ ...f, branchId: v })} testid="cadv-branch">{myBranches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</MasterSelect></Field>}
          <Field label="Received into"><MasterSelect kind="bank" newOnServer value={f.bankAccount} onChange={v => setF({ ...f, bankAccount: v })}>{d.accounts.filter(x => x.bank).map(x => <option key={x.code} value={x.code}>{x.name}</option>)}</MasterSelect></Field>
          <Field label="Reference"><input value={f.ref} onChange={e => setF({ ...f, ref: e.target.value })} placeholder={tAttr('e.g. TT 88412 or cheque number')} data-testid="cadv-ref" /></Field>
          <Field label="Note" wide><input value={f.note} onChange={e => setF({ ...f, note: e.target.value })} placeholder={tAttr('e.g. 30% deposit on the hotel order')} /></Field>
        </div>
        <div className="inline-form"><Btn variant="primary" disabled={busy || !f.customerId} onClick={receive} data-testid="cadv-save">Record advance</Btn><FormCtl dirty={JSON.stringify(f) !== JSON.stringify(cadvBlank())} onReset={() => setF(cadvBlank())} /><Btn onClick={() => setAdd(false)}>Cancel</Btn></div>
      </Section>}
      {a && <Section title={<>{a.no} · {cust(a.customerId)} <Badge tone={retLeft(a) > 0 ? 'amber' : 'green'}>{retLeft(a) > 0 ? `${fmtAED(retLeft(a))} unused` : 'Used up'}</Badge></>} actions={<><AdvancePrint side="customer" id={a.id} /><Btn onClick={() => { setSel(null); setRefund(null) }}>Close</Btn></>}>
        <div data-testid="cadv-detail">
          <p className="small muted">Received {fmtDate(a.date)} · {fmtAED(a.amount)}{a.ref ? ` · ${a.ref}` : ''}{a.soId ? ` · for ${d.salesOrders.find(s => s.id === a.soId)?.no}` : ''}{a.note ? ` · ${a.note}` : ''}</p>
          {server && a.uses ? <DepositUses side="customer" id={a.id} uses={a.uses} /> : <DataTable compact cols={[{ key: 'date', label: 'Date', type: 'date' }, { key: 'what', label: 'Used for' }, { key: 'amount', label: 'Amount', type: 'aed', total: true }]}
            rows={[...a.applied.map(x => ({ _id: x.id, date: x.date, what: `Invoice ${d.invoices.find(i => i.id === x.invoiceId)?.no ?? ''}`, amount: x.amount })), ...a.refunds.map(x => ({ _id: x.id, date: x.date, what: `Refund: ${x.reason}`, amount: x.amount }))]} empty="Not used yet." />}
          {retLeft(a) > 0 && <>
            <h4>{tx('Their open invoices')}</h4>
            <DataTable compact cols={[
              { key: 'no', label: 'Invoice' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'total', label: 'Total', type: 'aed' }, { key: 'left', label: 'Left to pay', type: 'aed' },
              { key: 'act', label: 'Apply', noSort: true, noCsv: true, render: x => canPost ? <span className="rem-acts">
                <input value={amt[String(x._id)] ?? String(x.sug)} onChange={e => setAmt({ ...amt, [String(x._id)]: e.target.value })} inputMode="decimal" aria-label={`Apply to ${x.no}`} style={{ width: 100 }} data-testid={`cadv-amt-${x.no}`} />
                <Btn size="sm" variant="primary" disabled={busy} onClick={() => apply(a.id, String(x._id), Number(amt[String(x._id)] ?? x.sug))} data-testid={`cadv-apply-${x.no}`}>Apply</Btn>
                <button className="link small" onClick={() => openDrawer({ kind: 'invoice', id: String(x._id) })}>{tx('Open')}</button></span> : null },
            ]} rows={invoicesForAdvance(d, a).map(i => ({ _id: i.id, no: i.no, date: i.date, total: i.total, left: invoiceBalance(i), sug: Math.min(retLeft(a), invoiceBalance(i)) }))} empty="No open invoices for this customer yet. When their invoice is posted, apply the advance here." />
            {canPost && (refund ? <div className="inline-form" data-testid="cadv-refund-form">
              <input inputMode="decimal" value={refund.amount} onChange={e => setRefund({ ...refund, amount: e.target.value })} aria-label={tAttr('Refund amount')} style={{ width: 110 }} data-testid="cadv-refund-amt" />
              <input value={refund.reason} onChange={e => setRefund({ ...refund, reason: e.target.value })} placeholder={tAttr('Why, e.g. Order cancelled')} aria-label={tAttr('Refund reason')} data-testid="cadv-refund-reason" />
              {!a.bankAccount && <select value={refund.bank ?? ''} onChange={e => setRefund({ ...refund, bank: e.target.value })} aria-label={tAttr('Pay the refund from')} data-testid="cadv-refund-bank">{banks.map(x => <option key={x.code} value={x.code}>{x.code} · {x.name}</option>)}</select>}
              <Btn variant="primary" disabled={busy || !(a.bankAccount || refund.bank)} onClick={() => doRefund(a.id, refund, a.bankAccount || refund.bank || '')} data-testid="cadv-refund-save">Refund</Btn>
              <Btn onClick={() => setRefund(null)}>Cancel</Btn></div>
              : <Btn variant="ghost" icon={<Undo2 size={14} />} onClick={() => setRefund({ amount: String(retLeft(a)), reason: '', bank: banks[0]?.code })} data-testid="cadv-refund">Refund unused amount</Btn>)}
          </>}
        </div>
      </Section>}
      <Section title="All customer advances">
        <div data-testid="cadv-list"><DataTable compact cols={[
          { key: 'no', label: 'Advance' }, { key: 'date', label: 'Received', type: 'date' }, { key: 'cust', label: 'Customer' }, { key: 'ref', label: 'Reference' },
          { key: 'amount', label: 'Amount', type: 'aed', total: true }, { key: 'used', label: 'Applied', type: 'aed', total: true }, { key: 'ref2', label: 'Refunded', type: 'aed', total: true }, { key: 'left', label: 'Unused', type: 'aed', total: true },
          { key: 'status', label: 'Status', render: r => <span data-testid={`cadv-status-${r.no}`}><StatusBadge status={String(r.status)} /></span> },
        ]} rows={list.map(x => ({ _id: x.id, status: depositStatus(x.amount, retApplied(x), retRefunded(x)), no: x.no, date: x.date, cust: cust(x.customerId), ref: x.ref, amount: x.amount, used: retApplied(x), ref2: retRefunded(x), left: retLeft(x) }))} onRowClick={x => setSel(String(x._id))} rowName={x => String(x.no)} empty="No advances yet." /></div>
      </Section>
    </div>
  )
}

/* ================= Finance › Bank Rules ================= */
export function BankRulesPage() {
  const { idx, user, busy, can, navigate } = useApp()
  const run = useRun()
  const d = idx.data
  const rules = bankRules(d)
  const canPost = can('finance', 'post')
  const waiting = (d.bankFeed ?? []).filter(f => !f.matched)
  const hits = useMemo(() => waiting.map(f => ({ f, r: ruleFor(d, f.narrative, f.amount) })).filter(x => x.r), [d, waiting])
  const [form, setForm] = useState<null | { id?: string; name: string; contains: string; direction: RuleDirection; account: string; vat: boolean; memo: string }>(null)
  const [test, setTest] = useState('DEWA BILL PAYMENT 2004561237')
  const testHit = ruleFor(d, test, -100)
  const acc = (c: string) => `${c} · ${d.accounts.find(a => a.code === c)?.name ?? ''}`
  return (
    <div>
      <PageHeader title="Bank Rules" subtitle={<span className="muted">{tx("Tell the system how to book lines that come every month. When a bank statement line contains the words of a rule, it is offered for booking to the rule's account (with 5% VAT split out if you tick it), and \"Accept sure matches\" on Bank & Cash books them all at once. Rules are tried from the top; the first one that fits wins.")}</span>}
        actions={canPost ? <><Btn onClick={() => navigate({ module: 'finance', page: 'bank' })} icon={<Landmark size={16} />}>Bank &amp; Cash</Btn><Btn variant="primary" icon={<Plus size={16} />} onClick={() => setForm({ name: '', contains: '', direction: 'Money out', account: '6300', vat: true, memo: '' })} data-testid="br-new">New rule</Btn></> : undefined} />
      <div className="kpis kpis-4">
        <Kpi icon={<ListChecks size={18} />} label="Active rules" value={String(rules.filter(r => r.active).length)} sub={tf('{n} in all', { n: rules.length })} />
        <Kpi icon={<Landmark size={18} />} label="Statement lines waiting" value={String(waiting.length)} sub="not matched yet" tone={waiting.length ? 'amber' : 'green'} />
        <Kpi icon={<Repeat size={18} />} label="Lines a rule will book" value={String(hits.length)} sub={hits.length ? fmtAED(hits.reduce((s, x) => s + Math.abs(x.f.amount), 0)) : 'none waiting'} tone="green" testid="br-hits" />
        <Kpi icon={<CalendarClock size={18} />} label="Lines booked by rules" value={String(rules.reduce((s, r) => s + r.used, 0))} sub="since the rules were set" />
      </div>
      {form && <Section title={form.id ? 'Edit rule' : 'New bank rule'} actions={<Btn onClick={() => setForm(null)}>Cancel</Btn>}>
        <div className="form-grid" data-testid="br-form">
          <Field label="Rule name"><input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder={tAttr('e.g. DEWA bills')} data-testid="br-name" /></Field>
          <Field label="Narrative contains" hint="Separate words with commas: all must appear (e.g. SALIK, TOP UP)"><input value={form.contains} onChange={e => setForm({ ...form, contains: e.target.value })} placeholder="e.g. DEWA" data-testid="br-contains" /></Field>
          <Field label="Applies to"><select value={form.direction} onChange={e => setForm({ ...form, direction: e.target.value as RuleDirection })} data-testid="br-dir">{(['Money out', 'Money in', 'Either'] as RuleDirection[]).map(x => <option key={x}>{x}</option>)}</select></Field>
          <Field label="Book to account"><MasterSelect kind="account" newOnServer value={form.account} onChange={v => setForm({ ...form, account: v })} testid="br-account">{d.accounts.filter(a => !a.bank).map(a => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</MasterSelect></Field>
          <Field label="VAT"><label className="check"><input type="checkbox" checked={form.vat} onChange={e => setForm({ ...form, vat: e.target.checked })} data-testid="br-vat" /> {tx('The amount includes 5% VAT: split it out')}</label></Field>
          <Field label="Description on the entry"><input value={form.memo} onChange={e => setForm({ ...form, memo: e.target.value })} placeholder={tAttr('e.g. DEWA bill')} /></Field>
        </div>
        <div className="inline-form"><Btn variant="primary" disabled={busy} onClick={() => void run(dd => { saveRule(dd, form, user.id) }, () => bankRuleOnServer({ ...form, version: rules.find(r => r.id === form.id)?.version }), form.id ? 'Rule saved.' : 'Rule created. Matching lines on the statement are now offered for booking.').then(done => { if (done) setForm(null) })} data-testid="br-save">{form.id ? 'Save rule' : 'Create rule'}</Btn></div>
      </Section>}
      <Section title="Rules, in the order they are tried">
        <div data-testid="br-list"><DataTable compact cols={[
          { key: 'order', label: '#', type: 'num' }, { key: 'name', label: 'Rule' }, { key: 'contains', label: 'Narrative contains' }, { key: 'dir', label: 'Applies to' }, { key: 'acc', label: 'Books to' },
          { key: 'vat', label: 'VAT' }, { key: 'used', label: 'Used', type: 'num' }, { key: 'active', label: 'Status', render: x => <Badge tone={x.active ? 'green' : 'neutral'}>{x.active ? 'On' : 'Off'}</Badge> },
          { key: 'act', label: '', noSort: true, noCsv: true, render: x => canPost ? <span className="rem-acts">
            <button className="link small" aria-label={tAttr('Move up')} disabled={busy || x.order === 1} onClick={() => void run(dd => moveRule(dd, String(x._id), -1), () => moveBankRuleOnServer(String(x._id), -1))} data-testid={`br-up-${x.order}`}><ArrowUp size={14} /></button>
            <button className="link small" aria-label={tAttr('Move down')} disabled={busy || x.order === rules.length} onClick={() => void run(dd => moveRule(dd, String(x._id), 1), () => moveBankRuleOnServer(String(x._id), 1))} data-testid={`br-down-${x.order}`}><ArrowDown size={14} /></button>
            <button className="btn btn-sm btn-edit" onClick={() => { const r = rules.find(y => y.id === x._id)!; setForm({ id: r.id, name: r.name, contains: r.contains.join(', '), direction: r.direction, account: r.account, vat: r.vat, memo: r.memo }) }} data-testid={`br-edit-${x.order}`}>{tx('Edit')}</button>
            <button className="link small" disabled={busy} onClick={() => void run(dd => toggleRule(dd, String(x._id), user.id), () => toggleBankRuleOnServer(String(x._id)))} data-testid={`br-toggle-${x.order}`}>{x.active ? 'Switch off' : 'Switch on'}</button></span> : null },
        ]} rows={rules.map((r, i) => ({ _id: r.id, order: i + 1, name: r.name, contains: r.contains.join(' + '), dir: r.direction, acc: acc(r.account), vat: tx(r.vat ? '5% split out' : 'No VAT'), used: r.used, active: r.active }))} empty="No rules yet." /></div>
      </Section>
      <Section title="Try a narrative">
        <div className="inline-form"><input value={test} onChange={e => setTest(e.target.value)} style={{ minWidth: 340 }} aria-label={tAttr('Bank narrative to test')} data-testid="br-test" />
          <span data-testid="br-test-result">{testHit ? <><Badge tone="green">{testHit.name}</Badge> {tf(testHit.vat ? 'books to {account}, VAT split out' : 'books to {account}', { account: acc(testHit.account) })}</> : <Badge tone="neutral">No rule fits: it waits for a person</Badge>}</span></div>
      </Section>
      <Section title="Statement lines a rule will book">
        <DataTable compact cols={[{ key: 'date', label: 'Date', type: 'date' }, { key: 'narrative', label: 'Bank narrative' }, { key: 'amount', label: 'Amount', type: 'aed' }, { key: 'rule', label: 'Rule' }, { key: 'acc', label: 'Books to' }]}
          rows={hits.map(x => ({ _id: x.f.id, date: x.f.date, narrative: x.f.narrative, amount: x.f.amount, rule: x.r!.name, acc: acc(x.r!.account) }))} empty="Nothing waiting that a rule fits. Import a statement on Bank & Cash." />
        {hits.length > 0 && canPost && <p className="small muted">Open <button className="link" onClick={() => navigate({ module: 'finance', page: 'bank' })}>{tx('Bank & Cash')}</button> and click "Book by rule" on each line, or "Accept sure matches" to book them together.</p>}
      </Section>
    </div>
  )
}
