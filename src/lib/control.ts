/* Financial control: profit by branch, department, project and cost centre, budgets against actuals, period close,
   fixed assets with depreciation, and employee expense claims. Ideas follow ERPNext's accounts and HR modules; the code is our own. */
import { NO } from './noName'
import type { Asset, Data, ExpenseClaim, ListValue } from './types'
import { PostingError, VAT_RATE, assertVatOpen, buildIndex, nextNo, type Index } from './engine'
import { ACC, addJournal, balances, journalFor, unbilledReceipts, vatPeriods, type JournalEntry } from './accounting'
import { audit } from './approvals'
import { wfGuard } from './customize'
import { addDays, round2, today, uid } from './util'
import { fiscalYear, vatReturnFor } from './tax'

const fail = (msg: string): never => { throw new PostingError(msg) }
export const CTRL_ACC = { accDep: '1590', depreciation: '6950', disposalGain: '4200', disposalLoss: '6960', claims: '2310' } as const

/* ---------------- cost centres ---------------- */
export const HO = 'HO'
/** A ledger line keeps the cost centre's code, and a branch's cost centre has the branch's code (29 Dec: the report looked for
 *  the branch's id, so on the server every amount fell outside its columns). Head Office is the branch HO where there is one. */
const ccId = (d: Data) => {
  const byCode = new Map(d.branches.map(b => [b.code.toUpperCase(), b.id])), ids = new Set(d.branches.map(b => b.id))
  return (cc?: string) => (!cc ? HO : ids.has(cc) ? cc : byCode.get(cc.toUpperCase()) ?? cc)
}
/** The cost centre of a ledger line: its own, else the branch it is booked in, else its document's. */
const lineCc = (l: { cc?: string; br?: string }, e: { cc?: string }) => l.cc ?? l.br ?? e.cc
/** Every branch, Head Office, and the cost centres added under Masters › Cost Centres (projects, departments …).
 *  used: also those switched off since that still have amounts. */
export function costCentres(d: Data, used: Iterable<string> = []) {
  const id = ccId(d), out = d.branches.map(b => ({ id: b.id, name: b.name }))
  if (id(HO) === HO || (d.budgets ?? []).some(b => b.cc === HO)) out.push({ id: HO, name: 'Head Office' })
  const values = (d.lists?.values ?? []).filter(v => v.list === 'cost_centre')
  const add = (code: string, name: string) => { if (!out.some(c => c.id === id(code))) out.push({ id: code, name }) }
  for (const v of values) if (v.active) add(v.code, v.name)
  for (const code of used) add(code, values.find(v => v.code === code)?.name ?? code)
  return out
}
/** What the columns of the report are. Every line has its branch; a cost centre (a department's, a project's or one added by
 *  hand) comes on top of it, so each view adds up to the same total. */
export type CcView = 'branch' | 'department' | 'project' | 'centre'
/** Lines with no cost centre of the kind shown. */
export const NONE = '-'
const madeFor = (d: Data) => new Map((d.lists?.values ?? []).filter(v => v.list === 'cost_centre').map(v => [v.code, v]))
/** The columns of a view, and the column a line falls in. */
export function viewOf(d: Data, view: CcView) {
  const id = ccId(d), made = madeFor(d)
  if (view === 'branch') {
    return { ccs: d.branches.map(b => ({ id: b.id, name: b.name })), at: (l: { cc?: string; br?: string }, e: { cc?: string }) => l.br ? id(l.br) : id(lineCc(l, e)) }
  }
  // a cost centre made with a branch and switched off since only repeats the branch, so it is no cost centre here
  const shown = (v: ListValue) => (view === 'centre' ? !(v.madeFor === 'branch' && !v.active) : v.madeFor === view)
  const ccs = [...made.values()].filter(v => v.active && shown(v)).map(v => ({ id: v.code, name: v.name })).sort((a, b) => a.name.localeCompare(b.name))
  return { ccs, at: (l: { cc?: string }) => { const v = l.cc ? made.get(l.cc) : undefined; return v ? (shown(v) ? v.code : NONE) : view === 'centre' && l.cc && id(l.cc) === l.cc && !d.branches.some(b => b.id === l.cc) ? l.cc : NONE } }
}
/** What the lines without a department, project or cost centre stand under. */
export const noneName = (view: CcView) => view === 'department' ? NO.department : view === 'project' ? NO.project : NO.costCentre
/** Income and expenses per branch, department, project or cost centre for a period. */
export function pnlByCostCentre(idx: Index, entries: JournalEntry[], from: string, to: string, view: CcView = 'branch') {
  const acc = new Map(idx.data.accounts.map(a => [a.code, a]))
  const v = viewOf(idx.data, view), used = new Set<string>()
  const rows = new Map<string, Record<string, number>>()
  for (const e of entries) {
    if (e.date < from || e.date > to) continue
    for (const l of e.lines) {
      const a = acc.get(l.account); if (!a || (a.type !== 'Income' && a.type !== 'Expense')) continue
      const cc = v.at(l, e); used.add(cc)
      const r = rows.get(l.account) ?? {}; r[cc] = (r[cc] ?? 0) + (a.type === 'Income' ? l.credit - l.debit : l.debit - l.credit); rows.set(l.account, r)
    }
  }
  // a project can be one of hundreds: only those with amounts have a column. One switched off since still shows its amounts
  const known = madeFor(idx.data), ccs = view === 'project' ? v.ccs.filter(c => used.has(c.id)) : [...v.ccs]
  for (const c of used) if (c !== NONE && !ccs.some(x => x.id === c)) ccs.push({ id: c, name: known.get(c)?.name ?? (c === HO ? 'Head Office' : c) })
  if (view !== 'branch') ccs.push({ id: NONE, name: noneName(view) })
  const lines = [...rows].map(([code, v]) => ({ code, name: acc.get(code)!.name, type: acc.get(code)!.type, by: Object.fromEntries(ccs.map(c => [c.id, round2(v[c.id] ?? 0)])), total: round2(Object.values(v).reduce((s, x) => s + x, 0)) }))
    .sort((a, b) => a.code.localeCompare(b.code))
  const tot = (type: 'Income' | 'Expense') => Object.fromEntries(ccs.map(c => [c.id, round2(lines.filter(l => l.type === type).reduce((s, l) => s + l.by[c.id], 0))]))
  const income = tot('Income'), expense = tot('Expense')
  const profit = Object.fromEntries(ccs.map(c => [c.id, round2(income[c.id] - expense[c.id])]))
  return { ccs, lines, income, expense, profit }
}

/* ---------------- budgets ---------------- */
export function setBudget(d: Data, p: { year: string; account: string; cc: string; amount: number }) {
  if (!(p.amount >= 0)) fail('A budget cannot be negative.')
  const a = d.accounts.find(x => x.code === p.account) ?? fail('Unknown account.')
  if (a.type !== 'Expense' && a.type !== 'Income') fail('Budgets are set on income and expense accounts.')
  const list = d.budgets ??= []
  const ex = list.find(b => b.year === p.year && b.account === p.account && b.cc === p.cc)
  if (ex) ex.amount = round2(p.amount); else list.push({ id: uid('bud'), ...p, amount: round2(p.amount) })
}
/** Budget against actual to a date: the budget is spread evenly over the year. */
export function budgetVsActual(idx: Index, entries: JournalEntry[], year: string, cc: string, asOf: string) {
  const d = idx.data, fy = fiscalYear(d, `${year}-06-30`)
  const to = asOf < fy.to ? asOf : fy.to
  const share = Math.min(1, Math.max(0, (new Date(to).getTime() - new Date(fy.from).getTime()) / 86400000 + 1) / 365)
  const acc = new Map(d.accounts.map(a => [a.code, a]))
  const toId = ccId(d), actual = new Map<string, number>()
  for (const e of entries) {
    if (e.date < fy.from || e.date > to) continue
    for (const l of e.lines) { const a = acc.get(l.account); if (!a || (a.type !== 'Expense' && a.type !== 'Income')) continue
      // a branch's budget counts all that is spent there; a cost centre's, what is booked on it
      if (cc !== 'all' && toId(lineCc(l, e)) !== cc && l.br !== cc) continue
      actual.set(l.account, (actual.get(l.account) ?? 0) + (a.type === 'Income' ? l.credit - l.debit : l.debit - l.credit)) }
  }
  const budgets = (d.budgets ?? []).filter(b => b.year === year && (cc === 'all' ? true : b.cc === cc))
  const codes = new Set([...budgets.map(b => b.account), ...[...actual.keys()].filter(c => acc.get(c)?.type === 'Expense')])
  return [...codes].map(code => {
    // the same money can be budgeted by branch and again by department: the company's budget is one of the two, the larger
    const sum = (of: (b: { cc: string }) => boolean) => budgets.filter(b => b.account === code && of(b)).reduce((s, b) => s + b.amount, 0)
    const byBranch = (b: { cc: string }) => b.cc === HO || d.branches.some(x => x.id === b.cc)
    const budget = round2(cc === 'all' ? sum(b => b.cc === 'all') + Math.max(sum(byBranch), sum(b => b.cc !== 'all' && !byBranch(b))) : sum(b => b.cc === cc))
    const toDate = round2(budget * share), act = round2(actual.get(code) ?? 0)
    const income = acc.get(code)?.type === 'Income'
    const variance = round2(income ? act - toDate : toDate - act)
    return { code, name: acc.get(code)?.name ?? code, type: acc.get(code)?.type ?? 'Expense', budget, toDate, actual: act, variance, used: budget ? act / budget : null, over: !income && budget > 0 && act > toDate * 1.05 }
  }).sort((a, b) => a.code.localeCompare(b.code))
}

/* ---------------- period close ---------------- */
export function closeChecklist(idx: Index, through: string) {
  const d = idx.data
  const rec = d.bankRecs[ACC.bank]
  const unreconciled = rec ? rec.statementDate < through : true
  const vat = vatPeriods(today(), 8).filter(p => p.to <= through && p.to >= (d.invoices.reduce((m, i) => (i.date < m ? i.date : m), today())))
  const vatOpen = vat.filter(p => !vatReturnFor(d, p.id))
  const grni = d.pos.reduce((s, po) => s + unbilledReceipts(d, po.id).filter(r => r.date <= through).length, 0)
  const drafts = d.transfers.filter(t => t.status === 'Draft' && t.date <= through).length
  const depMonth = through.slice(0, 7)
  const depMissing = (d.assets ?? []).filter(a => !a.disposed && a.purchaseDate.slice(0, 7) < depMonth && !a.depreciated.some(x => x.month === depMonth) && depreciationLeft(a) > 0)
  const claims = (d.claims ?? []).filter(c => c.status === 'Submitted' && c.date <= through).length
  return [
    { id: 'bank', label: 'Bank statement reconciled to the period end', ok: !unreconciled, detail: rec ? `Statement to ${rec.statementDate}` : 'No statement entered', go: ['finance', 'bank'] as const },
    { id: 'vat', label: 'VAT returns filed for quarters that ended', ok: vatOpen.length === 0, detail: vatOpen.length ? `${vatOpen.map(p => p.label).join(', ')} not filed` : 'All filed', go: ['finance', 'vat'] as const },
    { id: 'grni', label: 'Goods received have their supplier bills', ok: grni === 0, detail: grni ? `${grni} receipts not billed yet (accrued as goods received not invoiced)` : 'All billed', go: ['procurement', 'receipts'] as const, soft: true },
    { id: 'dep', label: `Depreciation posted for ${depMonth}`, ok: depMissing.length === 0, detail: depMissing.length ? `${depMissing.length} assets to depreciate` : 'Posted', go: ['finance', 'assets'] as const },
    { id: 'claims', label: 'Expense claims decided', ok: claims === 0, detail: claims ? `${claims} waiting for approval` : 'None waiting', go: ['hr', 'claims'] as const, soft: true },
    { id: 'drafts', label: 'No draft transfers left in the period', ok: drafts === 0, detail: drafts ? `${drafts} drafts` : 'None', go: ['inventory', 'transfers'] as const, soft: true },
  ]
}
export function lockBooks(d: Data, through: string, by: string) {
  if (!through) fail('Choose the last day to close.')
  if (through >= today()) fail('Only past days can be closed.')
  if (d.company.lockDate && through < d.company.lockDate) fail(`The books are already closed through ${d.company.lockDate}. Reopen first to move the date back.`)
  d.company.lockDate = through
  audit(d, by, 'company', 'Books', 'Period closed', `Closed through ${through}`)
}
export function reopenBooks(d: Data, to: string | undefined, by: string, reason: string) {
  if (!reason.trim()) fail('Say why the period is being reopened.')
  const was = d.company.lockDate
  d.company.lockDate = to || undefined
  audit(d, by, 'company', 'Books', 'Period reopened', `${was} → ${to || 'open'} · ${reason.trim()}`)
}

/* ---------------- fixed assets ---------------- */
export const monthlyDep = (a: Asset) => round2((a.cost - a.salvage) / a.lifeMonths)
export const accumulated = (a: Asset, through = '9999-12') => round2(a.depreciated.filter(x => x.month <= through).reduce((s, x) => s + x.amount, 0))
export const bookValue = (a: Asset, through?: string) => round2(a.cost - accumulated(a, through))
export const depreciationLeft = (a: Asset) => round2(a.cost - a.salvage - accumulated(a))
export function addAsset(d: Data, p: Omit<Asset, 'id' | 'no' | 'depreciated'>, by: string): Asset {
  if (!p.name.trim()) fail('Name the asset.')
  if (!(p.cost > 0)) fail('Enter what the asset cost.')
  if (!(p.lifeMonths >= 1)) fail('Enter its useful life in months.')
  if (p.salvage < 0 || p.salvage >= p.cost) fail('Salvage value must be less than the cost.')
  if (!d.accounts.find(a => a.code === p.account && a.type === 'Asset')) fail('Choose a fixed asset account.')
  const a: Asset = { ...p, id: uid('ast'), no: nextNo(d, 'AST'), depreciated: [] }
  d.assets = [...(d.assets ?? []), a]
  audit(d, by, a.id, a.no, 'Asset added', `${a.name} · AED ${a.cost.toFixed(2)} over ${a.lifeMonths} months`)
  return a
}
/** Post one month's depreciation for every asset that owes it. */
export function postDepreciation(d: Data, month: string, by: string) {
  const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10)
  const due = (d.assets ?? []).filter(a => !a.disposed && a.purchaseDate.slice(0, 7) < month && !a.depreciated.some(x => x.month === month) && depreciationLeft(a) > 0)
  if (!due.length) fail(`Nothing to depreciate for ${month}.`)
  const amounts = due.map(a => ({ a, amt: Math.min(monthlyDep(a), depreciationLeft(a)) }))
  const total = round2(amounts.reduce((s, x) => s + x.amt, 0))
  const j = addJournal(d, { date: end, memo: `Depreciation ${month} · ${due.length} assets`, lines: [...amounts.map(x => ({ account: CTRL_ACC.depreciation, debit: x.amt, credit: 0, cc: x.a.branchId })), { account: CTRL_ACC.accDep, debit: 0, credit: total }] }, true)
  for (const x of amounts) x.a.depreciated.push({ month, amount: round2(x.amt), journalId: j.id })
  audit(d, by, j.id, j.no, 'Depreciation posted', `${month} · AED ${total.toFixed(2)}`)
  return j
}
export function disposeAsset(d: Data, id: string, p: { date: string; proceeds: number; bankAccount: string }, by: string) {
  const a = (d.assets ?? []).find(x => x.id === id) ?? fail('Asset not found.')
  if (a.disposed) fail(`${a.no} was already disposed of.`)
  if (p.proceeds < 0) fail('Proceeds cannot be negative.')
  assertVatOpen(d, p.date, 'The disposal')
  const acc = accumulated(a), nbv = round2(a.cost - acc), gl = round2(p.proceeds - nbv)
  const lines = [{ account: CTRL_ACC.accDep, debit: acc, credit: 0 }, { account: a.account, debit: 0, credit: a.cost }]
  if (p.proceeds) lines.push({ account: p.bankAccount, debit: round2(p.proceeds), credit: 0 })
  if (gl > 0) lines.push({ account: CTRL_ACC.disposalGain, debit: 0, credit: gl }); else if (gl < 0) lines.push({ account: CTRL_ACC.disposalLoss, debit: -gl, credit: 0 })
  const j = addJournal(d, { date: p.date, memo: `Disposal of ${a.no} ${a.name}`, lines: lines.filter(l => l.debit || l.credit), costCentre: a.branchId }, true)
  a.disposed = { date: p.date, proceeds: round2(p.proceeds), journalId: j.id, gainLoss: gl }
  audit(d, by, a.id, a.no, 'Disposed', `Proceeds AED ${p.proceeds.toFixed(2)} · ${gl >= 0 ? 'gain' : 'loss'} AED ${Math.abs(gl).toFixed(2)}`)
  return a
}

/* ---------------- expense claims ---------------- */
export const claimTotal = (c: ExpenseClaim) => round2(c.lines.reduce((s, l) => s + l.amount + l.vat, 0))
export function submitClaim(d: Data, p: { empId: string; date?: string; lines: { account: string; description: string; amount: number; withVat: boolean }[] }, by: string): ExpenseClaim {
  if (!d.employees.find(e => e.id === p.empId)) fail('Choose the employee.')
  const lines = p.lines.filter(l => l.description.trim() || l.amount)
  if (!lines.length) fail('Add at least one expense.')
  for (const l of lines) { if (!l.description.trim()) fail('Describe each expense.'); if (!(l.amount > 0)) fail(`Enter the amount for "${l.description}".`); if (!d.accounts.find(a => a.code === l.account && a.type === 'Expense')) fail('Choose an expense account.') }
  const c: ExpenseClaim = { id: uid('exc'), no: nextNo(d, 'EXC'), empId: p.empId, date: p.date ?? today(), status: 'Submitted',
    lines: lines.map(l => ({ account: l.account, description: l.description.trim(), amount: round2(l.amount), vat: l.withVat ? round2(l.amount * VAT_RATE) : 0 })) }
  d.claims = [...(d.claims ?? []), c]
  audit(d, by, c.id, c.no, 'Claim submitted', `AED ${claimTotal(c).toFixed(2)}`)
  return c
}
/** Approving books the expense (and recoverable VAT on tax invoices) against what is owed to the employee. */
export function decideClaim(d: Data, id: string, approve: boolean, by: string, note = '', date = today()) {
  const c = (d.claims ?? []).find(x => x.id === id) ?? fail('Claim not found.')
  if (c.status !== 'Submitted') fail(`${c.no} is already ${c.status.toLowerCase()}.`)
  if (!approve && !note.trim()) fail('Say why the claim is rejected.')
  if (approve) wfGuard(d, 'claim', c.id)
  const emp = d.employees.find(e => e.id === c.empId)
  c.status = approve ? 'Approved' : 'Rejected'; c.decidedBy = by; c.decidedOn = date; c.note = note.trim()
  if (approve) {
    const vat = round2(c.lines.reduce((s, l) => s + l.vat, 0))
    const lines = c.lines.map(l => ({ account: l.account, debit: l.amount, credit: 0, cc: emp?.branchId }))
    if (vat) lines.push({ account: ACC.vatIn, debit: vat, credit: 0, cc: undefined })
    lines.push({ account: CTRL_ACC.claims, debit: 0, credit: claimTotal(c), cc: undefined })
    c.journalId = addJournal(d, { date, memo: `Expense claim ${c.no} · ${emp?.name}`, lines, costCentre: emp?.branchId }, true).id
  }
  audit(d, by, c.id, c.no, approve ? 'Claim approved' : 'Claim rejected', note || undefined)
  return c
}
export function payClaim(d: Data, id: string, bankAccount: string, by: string, date = today()) {
  const c = (d.claims ?? []).find(x => x.id === id) ?? fail('Claim not found.')
  if (c.status !== 'Approved') fail(`${c.no} must be approved before it is paid.`)
  if (!d.accounts.find(a => a.code === bankAccount && a.bank)) fail('Choose a bank or cash account.')
  addJournal(d, { date, memo: `Expense claim ${c.no} reimbursed`, lines: [{ account: CTRL_ACC.claims, debit: claimTotal(c), credit: 0 }, { account: bankAccount, debit: 0, credit: claimTotal(c) }] }, true)
  c.status = 'Paid'; c.paidOn = date; c.bankAccount = bankAccount
  audit(d, by, c.id, c.no, 'Claim paid', `AED ${claimTotal(c).toFixed(2)}`)
  return c
}

/* ---------------- demo data ---------------- */
export function seedControl(d: Data, T: string) {
  d.budgets = []; d.assets = []; d.claims = []
  // the racking, forklift, furniture and vans bought at the start become assets, depreciated monthly to last month
  const fa = d.journals.filter(j => j.lines.some(l => l.account === '1500' || l.account === '1510') && j.auto)
  const specs: [string, string, string, string, number, number, number][] = []
  for (const j of fa) {
    const l = j.lines.find(x => x.account === '1500' || x.account === '1510')!
    if (l.account === '1500') { specs.push(['Warehouse racking and forklift', 'Warehouse equipment', '1500', 'BR-DXB', round2(l.debit * 0.7), 60, 2000], ['Office and showroom furniture', 'Furniture', '1500', 'BR-DXB', round2(l.debit * 0.3), 48, 0]) }
    else { specs.push(['Delivery van 1 (Dubai)', 'Vehicles', '1510', 'BR-DXB', round2(l.debit / 2), 60, 8000], ['Delivery van 2 (Sharjah)', 'Vehicles', '1510', 'BR-SHJ', round2(l.debit / 2), 60, 8000]) }
    for (const s of specs.splice(0)) addAsset(d, { name: s[0], category: s[1], account: s[2], branchId: s[3], purchaseDate: j.date, cost: s[4], lifeMonths: s[5], salvage: s[6] }, 'u2')
  }
  const lastMonth = addDays(`${T.slice(0, 7)}-01`, -1).slice(0, 7)
  const first = (d.assets ?? []).reduce((m, a) => (a.purchaseDate < m ? a.purchaseDate : m), T)
  for (let m = addDays(`${first.slice(0, 7)}-28`, 5).slice(0, 7); m <= lastMonth; m = addDays(`${m}-28`, 5).slice(0, 7)) { try { postDepreciation(d, m, 'u2') } catch { /* nothing due */ } }
  // budgets for this year: a little above last months' run rate, with freight over budget
  const year = T.slice(0, 4), idx = buildIndex(d), entries = journalFor(idx)
  const fy = fiscalYear(d, T), b = balances(idx, entries, fy.from, T)
  const share = Math.min(1, ((new Date(T).getTime() - new Date(fy.from).getTime()) / 86400000 + 1) / 365)
  for (const a of d.accounts.filter(x => x.type === 'Expense' && !['5000', '5100', '6900'].includes(x.code))) {
    const act = b.get(a.code)?.net ?? 0; if (act <= 0) continue
    const k = a.code === '6200' ? 0.8 : 1.15
    setBudget(d, { year, account: a.code, cc: 'all', amount: Math.round(act / share * k / 100) * 100 })
  }
  setBudget(d, { year, account: '4000', cc: 'all', amount: Math.round((-(b.get('4000')?.net ?? 0)) / share * 1.05 / 1000) * 1000 })
  // expense claims: one paid, one approved, one waiting
  const emps = d.employees.filter(e => e.status !== 'Left')
  const pick = (i: number) => emps[i % emps.length].id
  const c1 = submitClaim(d, { empId: pick(1), date: addDays(T, -18), lines: [{ account: '6200', description: 'Taxi to Jebel Ali for customs clearance', amount: 85, withVat: false }, { account: '6700', description: 'Printer toner, Sharaf DG', amount: 240, withVat: true }] }, 'u5')
  decideClaim(d, c1.id, true, 'u2', '', addDays(T, -16)); payClaim(d, c1.id, ACC.cash, 'u2', addDays(T, -15))
  const c2 = submitClaim(d, { empId: pick(3), date: addDays(T, -6), lines: [{ account: '6700', description: 'Site visit parking and Salik', amount: 64, withVat: false }] }, 'u5')
  decideClaim(d, c2.id, true, 'u2', '', addDays(T, -5))
  submitClaim(d, { empId: pick(5), date: addDays(T, -2), lines: [{ account: '6800', description: 'Lunch with Corniche FM facilities team', amount: 410, withVat: true }] }, 'u5')
}

/* ---------------- cash flow (direct method) ---------------- */
type CFSection = 'Operating' | 'Investing' | 'Financing'
const cfSection = (code: string, type?: string): CFSection =>
  code === '1500' || code === '1510' || code === CTRL_ACC.accDep ? 'Investing' : type === 'Equity' ? 'Financing' : 'Operating'
const CF_LABEL: Record<string, string> = { '1200': 'Received from customers', '1260': 'Advances from customers', '2100': 'Paid to suppliers', '2300': 'Salaries paid', '2210': 'VAT paid to the FTA', '2200': 'VAT paid to the FTA', '1410': 'VAT paid to the FTA', '2500': 'Corporate tax paid', '2310': 'Expense claims reimbursed', '1270': 'Cheques cleared from customers', '2160': 'Cheques paid to suppliers', '1500': 'Equipment bought or sold', '1510': 'Vehicles bought or sold', '3000': 'Capital introduced', '3100': 'Opening balances', '3200': 'Owner drawings and dividends' }
/** Every movement in bank and cash, grouped by what was on the other side of the entry. */
export function cashFlow(idx: Index, entries: JournalEntry[], from: string, to: string) {
  const acc = new Map(idx.data.accounts.map(a => [a.code, a]))
  const isCash = (c: string) => !!acc.get(c)?.bank
  const lines = new Map<string, { section: CFSection; label: string; amount: number }>()
  let opening = 0
  for (const e of entries) {
    const cash = round2(e.lines.filter(l => isCash(l.account)).reduce((s, l) => s + l.debit - l.credit, 0))
    if (!cash) continue
    if (e.date < from) { opening += cash; continue }
    if (e.date > to) continue
    const other = e.lines.filter(l => !isCash(l.account) && (l.debit || l.credit))
    if (!other.length) continue // transfer between bank accounts
    const big = other.reduce((m, l) => (Math.abs(l.debit - l.credit) > Math.abs(m.debit - m.credit) ? l : m))
    const a = acc.get(big.account)
    const section = cfSection(big.account, a?.type)
    const label = CF_LABEL[big.account] ?? (a?.type === 'Expense' ? `${a.name} paid` : a?.type === 'Income' ? `${a.name} received` : a?.name ?? big.account)
    const key = `${section}|${label}`
    const r = lines.get(key) ?? { section, label, amount: 0 }; r.amount = round2(r.amount + cash); lines.set(key, r)
  }
  const rows = [...lines.values()].sort((a, b) => a.section.localeCompare(b.section) || a.amount - b.amount)
  const total = (s: CFSection) => round2(rows.filter(r => r.section === s).reduce((t, r) => t + r.amount, 0))
  const sections = { Operating: total('Operating'), Investing: total('Investing'), Financing: total('Financing') }
  const net = round2(sections.Operating + sections.Investing + sections.Financing)
  return { rows, sections, opening: round2(opening), net, closing: round2(opening + net) }
}
