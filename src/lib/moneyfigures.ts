/* The money figures the UAT review (11 Dec) found shown differently on different screens: one rule for each, here,
   so every screen that shows the figure uses the same one. Pure functions, unit-tested in tests/moneyfigures.test.ts. */
import type { Movement, Payment, Transfer } from './types'
import { round2 } from './util'

/**
 * A transfer's value as its journals posted it: what left the sender at dispatch, and what the receipts have brought in so
 * far. Server mode reads the posted values; the demo works them out from its own movements. A draft has posted nothing (null).
 */
export function transferValue(t: Pick<Transfer, 'id' | 'dispatch' | 'value'>, movements: Pick<Movement, 'docId' | 'kind' | 'qty' | 'unitCost'>[]): { sent: number; received: number } | null {
  if (t.value) return t.value
  if (!t.dispatch) return null
  const sum = (kind: Movement['kind']) => round2(movements.filter(m => m.docId === t.id && m.kind === kind).reduce((s, m) => s + round2(Math.abs(m.qty) * (m.unitCost ?? 0)), 0))
  return { sent: sum('TRANSFER_OUT'), received: sum('TRANSFER_IN') }
}

/** Round 10: what a dispatched transfer still has in transit, at the cost it left the sender with (as Stock in transit, 1350,
 *  carries it), not at today's average cost (UAT retest: the list said 34.48 while the ledger held 34.25). Nothing left to
 *  receive is 0; with no posted value yet it falls back to `atToday`. */
export function transitLeft(t: Pick<Transfer, 'id' | 'dispatch' | 'value' | 'lines'>, movements: Pick<Movement, 'docId' | 'kind' | 'qty' | 'unitCost'>[], atToday: () => number): number {
  if (!t.dispatch) return 0
  // BR-109: what went back to the sender or was written off is no longer on the move
  const lines = t.lines as (Transfer['lines'][number])[]
  if (lines.reduce((s, l) => s + Math.max(0, l.qty - l.received - (l.returned ?? 0) - (l.writtenOff ?? 0)), 0) <= 0) return 0
  // 22 Dec: the server's own value of each line, so this total is always the sum of the lines the Stock in Transit report shows
  if (lines.every(l => l.transitValue !== undefined)) return round2(lines.reduce((s, l) => s + (transitQty(l) > 0 ? l.transitValue! : 0), 0))
  const v = transferValue(t, movements)
  const settled = lines.some(l => (l.returned ?? 0) > 0 || (l.writtenOff ?? 0) > 0)
  return v && v.sent > 0 && !settled ? round2(v.sent - v.received) : atToday()
}

type TLine = Transfer['lines'][number]
/** Units of a transfer line still on the move: not received, returned to the sender or written off. */
const transitQty = (l: TLine) => Math.max(0, l.qty - l.received - (l.returned ?? 0) - (l.writtenOff ?? 0))

/**
 * What one line of a dispatched transfer has in transit (22 Dec UAT: the report said 111.68 and the Transfers list 111.45,
 * because the report valued the units at today's average cost). Same rule as transitLeft, line by line, so the lines of a
 * transfer add up to it to the fils: the cost the goods left the sender with, less what has come out of transit by `asOf`.
 */
export function transitLineLeft(t: Pick<Transfer, 'id' | 'dispatch' | 'value' | 'lines'>, l: TLine, outstanding: number, movements: Pick<Movement, 'docId' | 'kind' | 'qty' | 'unitCost' | 'sku' | 'date'>[], asOf: string, avgToday: number): number {
  if (!t.dispatch || outstanding <= 0) return 0
  if (l.transitValue !== undefined) return l.transitValue
  const sum = (kind: Movement['kind']) => round2(movements.filter(m => m.docId === t.id && m.sku === l.sku && m.kind === kind && m.date <= asOf).reduce((s, m) => s + round2(Math.abs(m.qty) * (m.unitCost ?? 0)), 0))
  const sent = sum('TRANSFER_OUT')
  const settled = (l.returned ?? 0) > 0 || (l.writtenOff ?? 0) > 0
  return sent > 0 && !settled ? round2(sent - sum('TRANSFER_IN')) : round2(outstanding * avgToday)
}

/** The one name every screen gives the shared gross profit (Home, Executive MIS, Profitability & Margins). */
export const GP_LABEL = 'Gross profit on costed sales'

export interface GpBridge {
  /** Sales less cost of goods sold, as the ledger has them. */
  ledgerSales: number; ledgerCost: number; ledgerGp: number
  /** Sales whose goods have not left stock yet: the ledger counts them in full, gross profit on costed sales leaves them out. */
  notCosted: number
  /** Everything else between the two: ledger postings that are not invoice lines (stock adjustments, price differences,
   *  returns posted on their own, other sales accounts). Zero when the two agree once the uncosted sales are taken out. */
  other: number
  /** Gross profit on costed sales: net sales of invoice lines with a posted cost, less that cost. */
  costedGp: number
}
/**
 * Why the ledger's gross profit and gross profit on costed sales differ: ledger gross profit, less the sales not costed yet,
 * less (or plus) the other ledger items, equals gross profit on costed sales. Each step is rounded to the fils, and the
 * steps always add up, so the panel never shows a bridge that does not reconcile.
 */
export function grossProfitBridge(ledger: { revenue: number; cost: number }, costed: { gp: number; uncostedNet: number }): GpBridge {
  const ledgerSales = round2(ledger.revenue), ledgerCost = round2(ledger.cost), ledgerGp = round2(ledgerSales - ledgerCost)
  const notCosted = round2(costed.uncostedNet), costedGp = round2(costed.gp)
  return { ledgerSales, ledgerCost, ledgerGp, notCosted, other: round2(ledgerGp - notCosted - costedGp), costedGp }
}

/**
 * Bank and cash accounts whose book balance is below zero (an overdraft, or payments recorded before the money came in),
 * most overdrawn first. Balances are rounded to the fils, so a balance of a fraction of a fils is not an overdraft.
 */
export function overdrawnAccounts(accounts: { code: string; name: string; bank?: boolean }[], balanceOf: (code: string) => number): { code: string; name: string; balance: number }[] {
  return accounts.filter(a => a.bank).map(a => ({ code: a.code, name: a.name, balance: round2(balanceOf(a.code)) }))
    .filter(a => a.balance < 0).sort((a, b) => a.balance - b.balance || a.code.localeCompare(b.code))
}

/** 26 Dec: of the other bank and cash accounts, the one holding the most money, when it holds at least `amount`: named where
 *  an account is, or would go, below zero while the money sits in another account. Null when none holds enough. */
export function fundedAccount(accounts: { code: string; name: string; bank?: boolean }[], balanceOf: (code: string) => number, not: string, amount: number): { code: string; name: string; balance: number } | null {
  const best = accounts.filter(a => a.bank && a.code !== not).map(a => ({ code: a.code, name: a.name, balance: round2(balanceOf(a.code)) })).sort((a, b) => b.balance - a.balance || a.code.localeCompare(b.code))[0]
  return best && amount > 0 && best.balance >= round2(amount) ? best : null
}

/** 26 Dec (UAT: an account at minus 40.00 showed a plain green Reconciled): what the Difference box of a bank reconciliation
 *  says. empty: no book entries and no statement balance, so nothing to match; todo: not started; off: the ticked items and the
 *  statement differ; below: they agree, but the books have the account below zero; ok: they agree. */
export function recState(x: { entries: number; ticked: number; statement: number; difference: number; book: number }): 'empty' | 'todo' | 'off' | 'below' | 'ok' {
  if (!x.entries && !x.statement) return 'empty'
  if (!x.statement && !x.ticked) return 'todo'
  if (round2(x.difference) !== 0) return 'off'
  return round2(x.book) < 0 ? 'below' : 'ok'
}

/** Review item 6: how much of a customer receipt went to the customer's advance. The server stores it when the receipt is posted;
 * the demo works it out as the money not matched to an invoice. A foreign-currency receipt never leaves an advance. 0 means none. */
export function receiptAdvance(p: Pick<Payment, 'amount' | 'allocations' | 'advance' | 'fx'>): number {
  if (p.advance != null) return round2(p.advance)
  if (p.fx) return 0
  const left = round2(p.amount - p.allocations.reduce((s, a) => s + a.amount, 0))
  return left > 0 ? left : 0
}
