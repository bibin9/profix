/* Cash assistants: bank feed matching suggestions and a 13-week cash flow forecast.
   Matching pairs each bank statement line with a book entry by amount, date and the words in the narrative; a line
   with no book entry gets a suggestion instead (record the customer's transfer against the open invoice it pays, or
   book bank charges). The forecast starts from today's bank and cash balances and adds what customers owe (moved by
   how late each customer usually pays), post-dated cheques, supplier bills, payroll and the VAT return. */
import { ruleFor, bookByRule } from './books'
import type { Data } from './types'
import type { Index } from './engine'
import { PostingError, invoiceBalance } from './engine'
import { ACC, addJournal, bankLines, billBalance, journalFor, receiveCustomer, toggleCleared, vatSummary } from './accounting'
import { paymentRisk } from './ai'
import { audit } from './approvals'
import { addDays, daysBetween, round2, today, uid } from './util'
import { parseCsv, rowsToLines, type StatementLine } from './bankformats'

const fail = (m: string): never => { throw new PostingError(m) }
export interface FeedLine { id: string; account?: string; date: string; narrative: string; amount: number; matched?: { kind: 'ledger' | 'receipt' | 'charge' | 'rule'; key: string; docNo: string } }
export interface Suggestion { kind: 'ledger' | 'receipt' | 'charge' | 'rule'; score: number; why: string; key?: string; docNo: string; invoiceId?: string; ruleId?: string }

const toks = (s: string) => new Set(s.toUpperCase().replace(/[^A-Z0-9-]/g, ' ').split(/\s+/).filter(w => w.length >= 3))

export function suggestMatches(idx: Index, account: string = ACC.bank): { line: FeedLine; best?: Suggestion; others: Suggestion[] }[] {
  const d = idx.data
  const rec = d.bankRecs[account]
  const cleared = new Set(rec?.cleared ?? [])
  const taken = new Set((d.bankFeed ?? []).map(f => f.matched?.key).filter(Boolean) as string[])
  const book = bankLines(journalFor(idx), account).filter(l => !cleared.has(l.key) && !taken.has(l.key))
  const out: { line: FeedLine; best?: Suggestion; others: Suggestion[] }[] = []
  for (const f of (d.bankFeed ?? []).filter(x => !x.matched && (x.account ?? ACC.bank) === account)) {
    const ft = toks(f.narrative)
    const cands: Suggestion[] = book.filter(l => Math.abs((l.debit - l.credit) - f.amount) < 0.01 && Math.abs(daysBetween(l.date, f.date)) <= 7).map(l => {
      const lt = toks(`${l.docNo} ${l.ref} ${l.memo}`)
      const common = [...ft].filter(w => lt.has(w) || [...lt].some(x => x.length >= 5 && w.length >= 5 && (x.startsWith(w.slice(0, 5)) || w.startsWith(x.slice(0, 5))))).length
      const days = Math.abs(daysBetween(l.date, f.date))
      const score = Math.min(0.99, 0.55 + Math.min(0.3, common * 0.12) + (days === 0 ? 0.14 : days <= 2 ? 0.08 : 0))
      return { kind: 'ledger' as const, score: round2(score), why: `Same amount${days ? `, ${days} day${days > 1 ? 's' : ''} apart` : ', same day'}${common ? `, narrative mentions ${[...ft].filter(w => lt.has(w)).slice(0, 2).join(' ') || 'the party'}` : ''}`, key: l.key, docNo: l.docNo }
    }).sort((a, b) => b.score - a.score)
    if (!cands.length && f.amount > 0) {
      // money in with no book entry: which open invoice does it pay?
      const inv = d.invoices.filter(i => invoiceBalance(i) > 0).map(i => {
        const c = d.customers.find(x => x.id === i.customerId)
        const nameHit = [...toks(c?.name ?? '')].filter(w => ft.has(w)).length
        const score = (ft.has(i.no) ? 0.6 : 0) + (Math.abs(invoiceBalance(i) - f.amount) < 0.01 ? 0.3 : 0) + Math.min(0.2, nameHit * 0.1)
        return { i, c, score }
      }).filter(x => x.score >= 0.4).sort((a, b) => b.score - a.score)
      for (const x of inv.slice(0, 2)) cands.push({ kind: 'receipt', score: round2(Math.min(0.97, x.score)), why: `${x.c?.name} owes ${invoiceBalance(x.i).toFixed(2)} on ${x.i.no}${ft.has(x.i.no) ? '; the narrative quotes the invoice' : ''}`, docNo: x.i.no, invoiceId: x.i.id })
    }
    if (!cands.length) {
      const r = ruleFor(d, f.narrative, f.amount)
      if (r) cands.push({ kind: 'rule', score: 0.95, why: `Bank rule "${r.name}": book to ${r.account} ${d.accounts.find(a => a.code === r.account)?.name ?? ''}${r.vat ? ', VAT split out' : ''}`, docNo: r.account, ruleId: r.id })
    }
    if (!cands.length && f.amount < 0 && /CHARGE|FEE|COMMISSION|CHG|VAT ON/i.test(f.narrative)) cands.push({ kind: 'charge', score: 0.9, why: 'Bank charge in the narrative; book to 6600 Bank Charges', docNo: '6600' })
    out.push({ line: f, best: cands[0], others: cands.slice(1, 3) })
  }
  return out
}

/** Accept a suggestion: tick the book entry as cleared, or record the receipt / bank charge first and then tick it. */
export function acceptMatch(d: Data, feedId: string, s: Suggestion, by: string) {
  const f = (d.bankFeed ?? []).find(x => x.id === feedId) ?? fail('Statement line not found.')
  const account = f.account ?? ACC.bank
  if (f.matched) fail('That statement line is already matched.')
  const rec = d.bankRecs[account] ?? (d.bankRecs[account] = { statementDate: f.date, statementBalance: 0, cleared: [] })
  let key = s.key ?? '', docNo = s.docNo
  if (s.kind === 'receipt') {
    const p = receiveCustomer(d, s.invoiceId ?? fail('Choose the invoice.'), f.amount, account, f.date)
    key = p.id; docNo = p.no
  } else if (s.kind === 'rule') {
    const r = (d.bankRules ?? []).find(x => x.id === s.ruleId) ?? fail('That bank rule no longer exists.')
    const j = bookByRule(d, r, f, account)
    key = j.id; docNo = j.no
  } else if (s.kind === 'charge') {
    const j = addJournal(d, { date: f.date, memo: `Bank charges: ${f.narrative}`, lines: [{ account: '6600', debit: -f.amount, credit: 0 }, { account, debit: 0, credit: -f.amount }] }, true)
    key = j.id; docNo = j.no
  }
  if (!key) fail('Nothing to match.')
  if (!rec.cleared.includes(key)) toggleCleared(d, account, key)
  f.matched = { kind: s.kind, key, docNo }
  audit(d, by, f.id, docNo, 'Bank line matched', `${f.narrative} · ${f.amount.toFixed(2)}`)
}

/** Accept every suggested match to a book entry at or above the confidence given; proposed new entries still wait for a person. */
export function acceptSure(d: Data, idx: Index, account: string, by: string, min = 0.9) {
  const sure = suggestMatches(idx, account).filter(x => (x.best?.kind === 'ledger' || x.best?.kind === 'rule') && x.best.score >= min)
  for (const x of sure) acceptMatch(d, x.line.id, x.best!, by)
  return sure.length
}

/** Bring statement lines into the feed for matching, whatever file they came from. Lines already in are skipped. */
export function importLines(d: Data, account: string, lines: StatementLine[], format: string, by: string, skippedBefore = 0) {
  // the same line can arrive with its narrative wrapped differently (PDF columns, SWIFT 65-character lines) or cut short
  // (MT950 carries only 34 characters): same account, date and amount, and the narratives agree once spaces are removed
  const flat = (n: string) => n.replace(/\s+/g, '')
  const same = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 20 && a.slice(0, 20) === b.slice(0, 20))
  const have = new Map<string, string[]>()
  const put = (acc: string, date: string, amount: number, narr: string) => { const k = `${acc}|${date}|${round2(amount)}`; have.set(k, [...(have.get(k) ?? []), flat(narr)]) }
  for (const f of d.bankFeed ?? []) put(f.account ?? ACC.bank, f.date, f.amount, f.narrative)
  let added = 0, skipped = skippedBefore
  for (const l of lines) {
    const amount = round2(l.amount)
    if (!l.date || !amount) { skipped++; continue }
    const narrative = l.narrative.replace(/\s+/g, ' ').trim().toUpperCase().slice(0, 120)
    if ((have.get(`${account}|${l.date}|${amount}`) ?? []).some(n => same(n, flat(narrative)))) { skipped++; continue }
    put(account, l.date, amount, narrative)
    d.bankFeed = [...(d.bankFeed ?? []), { id: uid('bf'), account, date: l.date, narrative, amount }]
    added++
  }
  if (!added && !skipped) fail('No statement lines found. A CSV or Excel file needs columns for date, description and amount (or debit and credit).')
  if (added) audit(d, by, account, account, 'Bank statement imported', `${format}: ${added} lines${skipped ? `, ${skipped} skipped (blank or already in)` : ''}`)
  return { added, skipped }
}

/** Bring in a bank statement exported as CSV: date, description and either one signed amount or debit and credit columns. */
export function importStatement(d: Data, account: string, text: string, by: string) {
  const r = rowsToLines(parseCsv(text))
  return importLines(d, account, r.lines, 'CSV', by, r.skipped)
}

/** Lines for the sample statement files: what the bank would show next that is not in the feed yet. */
export function sampleStatementLines(idx: Index, account: string = ACC.bank, T = today()): StatementLine[] {
  const d = idx.data
  const rec = d.bankRecs[account]
  const cleared = new Set(rec?.cleared ?? [])
  const fed = new Set((d.bankFeed ?? []).map(f => `${f.date}|${round2(f.amount)}`))
  const quoted = (d.bankFeed ?? []).map(f => f.narrative).join(' ')
  const out: StatementLine[] = bankLines(journalFor(idx), account)
    .filter(l => !cleared.has(l.key) && !fed.has(`${l.date}|${round2(l.debit - l.credit)}`) && l.date <= T).slice(-2)
    .map(l => ({ date: l.date, amount: round2(l.debit - l.credit), narrative: `${l.debit > l.credit ? 'IBFT CR' : 'TRF DR'} ${l.memo.toUpperCase().replace(/[^A-Z0-9 ]/g, '').split(' ').slice(-3).join(' ')} ${l.docNo}` }))
  const open = d.invoices.filter(i => invoiceBalance(i) > 0 && !i.posShiftId && !quoted.includes(i.no) && d.customers.some(c => c.id === i.customerId && c.id !== 'c-walkin'))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0]
  if (open) out.push({ date: T, amount: invoiceBalance(open), narrative: `INWARD REMITTANCE ${(d.customers.find(c => c.id === open.customerId)?.name ?? '').toUpperCase().replace(/[^A-Z ]/g, '').split(' ').slice(0, 3).join(' ')} INV ${open.no}` })
  out.push({ date: T, amount: -26.25, narrative: 'OUTWARD TT CHARGES INCL VAT' })
  return out.sort((a, b) => a.date.localeCompare(b.date))
}

/* ---------------- 13-week cash flow forecast ---------------- */
export interface CashWeek { start: string; inflow: number; outflow: number; net: number; closing: number; items: { label: string; amount: number; kind: 'in' | 'out' }[] }
export function cashForecast(idx: Index, on = today(), weeks = 13) {
  const d = idx.data
  const entries = journalFor(idx)
  const bankAccs = d.accounts.filter(a => a.bank).map(a => a.code)
  const opening = round2(entries.filter(e => e.date <= on).reduce((s, e) => s + e.lines.filter(l => bankAccs.includes(l.account)).reduce((t, l) => t + l.debit - l.credit, 0), 0))
  const end = addDays(on, weeks * 7 - 1)
  const W: CashWeek[] = Array.from({ length: weeks }, (_, i) => ({ start: addDays(on, i * 7), inflow: 0, outflow: 0, net: 0, closing: 0, items: [] }))
  const put = (date: string, amount: number, label: string, kind: 'in' | 'out') => {
    const dt = date < on ? on : date
    if (dt > end || !amount) return
    const w = W[Math.floor(daysBetween(on, dt) / 7)]
    if (kind === 'in') w.inflow += amount; else w.outflow += amount
    w.items.push({ label, amount: round2(amount), kind })
  }
  // customers: due date moved by how late they usually pay; cheques in hand land on their cheque date instead
  const late = new Map(paymentRisk(d, on).map(r => [r.id, Math.max(0, r.avgLate)]))
  const pdcIn = (d.pdcs ?? []).filter(p => p.direction === 'in' && (p.status === 'In hand' || p.status === 'Deposited'))
  const covered = new Map<string, number>()
  for (const p of pdcIn) { for (const a of p.allocations) covered.set(a.docId, (covered.get(a.docId) ?? 0) + a.amount); put(p.chequeDate, p.amount, `Cheque ${p.chequeNo} · ${d.customers.find(c => c.id === p.partyId)?.name}`, 'in') }
  for (const i of d.invoices) {
    const left = round2(invoiceBalance(i) - (covered.get(i.id) ?? 0))
    if (left <= 0.005) continue
    const exp = addDays(i.dueDate, late.get(i.customerId) ?? 0)
    put(exp < on ? addDays(on, 7) : exp, left, `${i.no} · ${d.customers.find(c => c.id === i.customerId)?.name}${exp < on ? ' (overdue, chased)' : ''}`, 'in')
  }
  // suppliers: bills on their due date (overdue ones this week), cheques issued on their cheque date
  for (const p of (d.pdcs ?? []).filter(x => x.direction === 'out' && x.status === 'Issued')) put(p.chequeDate, p.amount, `Cheque ${p.chequeNo} · ${d.suppliers.find(s => s.id === p.partyId)?.name}`, 'out')
  const pdcOutBills = new Set((d.pdcs ?? []).filter(x => x.direction === 'out' && x.status === 'Issued').flatMap(p => p.allocations.map(a => a.docId)))
  for (const b of d.bills) { const left = billBalance(b); if (left > 0.005 && !b.hold && !pdcOutBills.has(b.id)) put(b.dueDate, left, `${b.no} · ${d.suppliers.find(s => s.id === b.supplierId)?.name}`, 'out') }
  // payroll on the 28th, at the last approved run's net pay
  const lastRun = [...d.payrolls].filter(r => r.approvedOn).sort((a, b) => b.month.localeCompare(a.month))[0]
  const pay = lastRun ? round2(lastRun.lines.reduce((s, l) => s + l.net, 0)) : 0
  for (let m = 0; m < 4; m++) { const mo = new Date(`${on.slice(0, 7)}-15T00:00:00Z`); mo.setUTCMonth(mo.getUTCMonth() + m); const dt = `${mo.toISOString().slice(0, 7)}-28`; if (dt >= on && pay) put(dt, pay, `Salaries ${dt.slice(0, 7)} (WPS)`, 'out') }
  // VAT for the quarter in progress, due on the 28th after it ends
  const q0 = Math.floor((Number(on.slice(5, 7)) - 1) / 3) * 3 + 1
  const qFrom = `${on.slice(0, 4)}-${String(q0).padStart(2, '0')}-01`
  const qEnd = addDays(addDays(`${on.slice(0, 4)}-${String(q0 + 2).padStart(2, '0')}-28`, 4).slice(0, 7) + '-01', -1)
  try {
    const due = round2(vatSummary(idx, qFrom, on).payable)
    if (due > 0) put(addDays(addDays(qEnd, 1), 27), due, `VAT return ${qFrom.slice(0, 7)} quarter`, 'out')
  } catch { /* no VAT pack */ }
  let run = opening
  for (const w of W) { w.inflow = round2(w.inflow); w.outflow = round2(w.outflow); w.net = round2(w.inflow - w.outflow); run = round2(run + w.net); w.closing = run }
  const low = W.reduce((m, w) => (w.closing < m.closing ? w : m), W[0])
  return { opening, weeks: W, low, end: W[W.length - 1].closing, totalIn: round2(W.reduce((s, w) => s + w.inflow, 0)), totalOut: round2(W.reduce((s, w) => s + w.outflow, 0)) }
}

/* ---------------- demo bank feed ---------------- */
export function seedBankFeed(d: Data, idx: Index, T: string) {
  const rec = d.bankRecs[ACC.bank]
  const cleared = new Set(rec?.cleared ?? [])
  const lines = bankLines(journalFor(idx), ACC.bank).filter(l => !cleared.has(l.key) && l.date <= addDays(T, -1))
  const narr = (l: (typeof lines)[number]) => {
    const amt = l.debit - l.credit
    const who = l.memo.replace(/^(Receipt from|Payment to|Refund to|Salary transfer:)\s*/i, '').toUpperCase().replace(/[^A-Z0-9 ]/g, '').split(' ').slice(0, 3).join(' ')
    return amt > 0 && /till/i.test(l.memo) ? `CASH DEPOSIT CDM AL QUOZ ${l.docNo}` : amt > 0 && /WALKIN/.test(who) ? `CARD SETTLEMENT MID 440217 ${l.ref}` : amt > 0 ? `IBFT CR ${who} REF ${l.ref || l.docNo}` : /Salar/i.test(l.memo) ? `WPS SALARY TRF ${l.ref}` : `TRF DR ${who} ${l.docNo}`
  }
  d.bankFeed = lines.map(l => ({ id: uid('bf'), account: ACC.bank, date: l.date, narrative: narr(l), amount: round2(l.debit - l.credit) }))
  // two lines with nothing in the books yet: a customer transfer quoting its invoice, and the monthly bank charge
  const open = d.invoices.filter(i => invoiceBalance(i) > 0 && !i.posShiftId && d.customers.some(c => c.id === i.customerId && c.id !== 'c-walkin')).sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0]
  if (open) d.bankFeed.push({ id: uid('bf'), account: ACC.bank, date: addDays(T, -1), narrative: `IBFT CR ${(d.customers.find(c => c.id === open.customerId)?.name ?? '').toUpperCase().replace(/[^A-Z ]/g, '').split(' ').slice(0, 3).join(' ')} ${open.no}`, amount: invoiceBalance(open) })
  d.bankFeed.push({ id: uid('bf'), account: ACC.bank, date: addDays(T, -1), narrative: 'MONTHLY ACCOUNT SERVICE CHARGE INCL VAT', amount: -52.5 })
  // the statement balance is the bank's figure, so it includes the two lines not yet in the books
  if (rec) rec.statementBalance = round2(rec.statementBalance + (open ? invoiceBalance(open) : 0) - 52.5)
}
