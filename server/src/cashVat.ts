import type { Tx } from './db.js'
import { D, Decimal } from './money.js'
import type { Principal } from './access.js'

/*
 * Cash payments and the input VAT limit (report step 11, phase A: record and warn; nothing here changes a posting or a
 * VAT 201 figure).
 *
 * Ministerial Decision No. 256 of 2026: for supplies dated on or after 1 Jan 2027, input VAT may not be recoverable when
 * the consideration is paid, or meant to be paid, in cash (notes and coins, or any way a bank cannot verify) and the
 * supply is over AED 100,000, or cash-paid supplies pass AED 1,000,000 in any 12 months in a row.
 *
 * How a bill is paid, part by part, in base currency (AED):
 *  - each supplier payment allocated to it, by the payment's own method, or else by the account it was paid from
 *    (Petty Cash or Till = cash; Bank Current Account or a registered bank = bank transfer); reversed payments left out;
 *  - each cheque (post-dated cheque issued) allocated to it, unless cancelled or bounced: a cheque is verifiable;
 *  - each advance to the supplier set off against it, by the account the advance was paid from;
 *  - the rest of what was settled (debit notes, contras, credits held): settled another way, never counted as cash;
 *  - what is still to pay, by how the bill says it will be paid; if it says nothing, the part is "unknown", which is
 *    shown but never counted as cash.
 * Open points the announcement leaves to FTA guidance are settings (gross or net value, the limits, the date), and
 * part-cash bills are shown as such, never silently treated as all cash or all bank.
 */

export const METHODS = ['bank_transfer', 'cheque', 'card', 'cash', 'other'] as const
export type Method = typeof METHODS[number]
export const METHOD_LABEL: Record<Method, string> = { bank_transfer: 'Bank transfer', cheque: 'Cheque', card: 'Card', cash: 'Cash', other: 'Other (not through a bank)' }

export interface CashVatSettings { cashMethods: Method[]; supplyLimit: Decimal; rollingLimit: Decimal; effectiveFrom: string; measure: 'gross' | 'net'; saved: boolean }
export const DEFAULTS = { cashMethods: ['cash', 'other'] as Method[], supplyLimit: '100000.00', rollingLimit: '1000000.00', effectiveFrom: '2027-01-01', measure: 'gross' as const }

export async function settingsOf(tx: Tx, companyId: string): Promise<CashVatSettings> {
  const r = (await tx.query<{ cash_methods: string[]; supply_limit: string; rolling_limit: string; effective_from: string; measure: 'gross' | 'net' }>(
    `SELECT cash_methods, supply_limit, rolling_limit, to_char(effective_from,'YYYY-MM-DD') AS effective_from, measure FROM cash_vat_settings WHERE company_id=$1`, [companyId])).rows[0]
  if (!r) return { cashMethods: [...DEFAULTS.cashMethods], supplyLimit: D(DEFAULTS.supplyLimit), rollingLimit: D(DEFAULTS.rollingLimit), effectiveFrom: DEFAULTS.effectiveFrom, measure: DEFAULTS.measure, saved: false }
  // cash itself always counts as cash
  const cm = [...new Set(['cash', ...r.cash_methods])].filter((m): m is Method => (METHODS as readonly string[]).includes(m))
  return { cashMethods: cm, supplyLimit: D(r.supply_limit), rollingLimit: D(r.rolling_limit), effectiveFrom: r.effective_from, measure: r.measure, saved: true }
}

export const isCash = (s: CashVatSettings, m: Method | null | undefined) => !!m && s.cashMethods.includes(m)

export function addMonths(iso: string, n: number) {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number]
  const t = new Date(Date.UTC(y, m - 1 + n, 1))
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate()
  t.setUTCDate(Math.min(d, last))
  return t.toISOString().slice(0, 10)
}

/** The method a payment from an account counts as, when the payment does not say: from the account itself. */
export async function accountMethods(tx: Tx, companyId: string): Promise<Map<string, Method | null>> {
  const accts = (await tx.query<{ code: string; purpose: string | null; group_id: string | null; registered: boolean }>(
    `SELECT a.code, a.purpose, a.group_id, EXISTS (SELECT 1 FROM bank_account b WHERE b.company_id=a.company_id AND b.account=a.code) AS registered
       FROM account a WHERE a.company_id=$1 AND a.bank`, [companyId])).rows
  const groups = new Map((await tx.query<{ id: string; parent_id: string | null }>('SELECT id, parent_id FROM account_group WHERE company_id=$1', [companyId])).rows.map(g => [g.id, g.parent_id]))
  const topOf = (g: string | null) => { let x = g, n = 0; while (x && n++ < 20) { if (x === 'g-bank' || x === 'g-cash') return x; x = groups.get(x) ?? null } return null }
  const out = new Map<string, Method | null>()
  for (const a of accts) {
    let m: Method | null = null
    if (a.purpose === 'cash' || a.purpose === 'till') m = 'cash'
    else if (a.purpose === 'bank' || a.registered) m = 'bank_transfer'
    else {
      const top = a.group_id ? topOf(a.group_id) : /^111/.test(a.code) ? 'g-bank' : /^11[2-9]/.test(a.code) ? 'g-cash' : null
      m = top === 'g-cash' ? 'cash' : top === 'g-bank' ? 'bank_transfer' : null
    }
    out.set(a.code, m)
  }
  return out
}

export interface PaymentPart { docNo: string; date: string; kind: 'payment' | 'advance' | 'cheque'; method: Method | null; from: 'payment' | 'account' | 'cheque'; account: string | null; amount: string; cash: boolean; evidence: number }
export interface Supply {
  billId: string; docNo: string; supplierId: string; supplierName: string; supplierInvoiceNo: string; branchId: string; billDate: string; supplyDate: string; supplyDateSet: boolean
  currency: string | null; fxRate: string | null; fxTotal: string | null; total: string; net: string; vat: string; intent: Method | null
  value: string; cash: string; bank: string; other: string; unknown: string; cashValue: string; cashShare: string; partCash: boolean
  parts: PaymentPart[]; evidence: number
}

const f2 = (d: Decimal) => d.toFixed(2)

/** Every bill with its date of supply from `from` to `to` (inclusive), split by how it is paid. Opening balances left out. */
export async function supplies(tx: Tx, companyId: string, s: CashVatSettings, f: { from?: string; to?: string; billIds?: string[]; supplierId?: string; branches?: string[] | null } = {}): Promise<Supply[]> {
  const bills = (await tx.query<{ id: string; doc_no: string; supplier_id: string; supplier_name: string; supplier_invoice_no: string; branch_id: string; bill_date: string; supply_date: string; supply_set: boolean
    currency: string | null; fx_rate: string | null; fx_total: string | null; total: string; subtotal: string; vat: string; paid: string; pay_intent: Method | null; evidence: number }>(
    `SELECT b.id, b.doc_no, b.supplier_id, s.name AS supplier_name, b.supplier_invoice_no, b.branch_id, to_char(b.doc_date,'YYYY-MM-DD') AS bill_date,
            to_char(COALESCE(b.supply_date, b.doc_date),'YYYY-MM-DD') AS supply_date, b.supply_date IS NOT NULL AS supply_set,
            b.currency, b.fx_rate, b.fx_total, b.total, b.subtotal, b.vat, b.paid, b.pay_intent,
            (SELECT count(*)::int FROM attachment t WHERE t.company_id=b.company_id AND t.doc_type='purchase_bill' AND t.doc_id=b.id AND t.removed_at IS NULL) AS evidence
       FROM purchase_bill b JOIN party s ON s.company_id=b.company_id AND s.id=b.supplier_id
      WHERE b.company_id=$1 AND NOT b.opening
        AND ($2::date IS NULL OR COALESCE(b.supply_date, b.doc_date) >= $2) AND ($3::date IS NULL OR COALESCE(b.supply_date, b.doc_date) <= $3)
        AND ($4::text[] IS NULL OR b.id = ANY($4)) AND ($5::text IS NULL OR b.supplier_id=$5) AND ($6::text[] IS NULL OR b.branch_id = ANY($6))
      ORDER BY COALESCE(b.supply_date, b.doc_date), b.doc_no`,
    [companyId, f.from ?? null, f.to ?? null, f.billIds ?? null, f.supplierId ?? null, f.branches ?? null])).rows
  if (!bills.length) return []
  const ids = bills.map(b => b.id)
  const acct = await accountMethods(tx, companyId)
  const pays = (await tx.query<{ bill_id: string; doc_no: string; date: string; pay_method: Method | null; bank_account: string; amount: string; evidence: number }>(
    `SELECT a.bill_id, sp.doc_no, to_char(sp.doc_date,'YYYY-MM-DD') AS date, pm.pay_method, sp.bank_account, a.amount,
            (SELECT count(*)::int FROM attachment t WHERE t.company_id=sp.company_id AND t.doc_type='supplier_payment' AND t.doc_id=sp.id AND t.removed_at IS NULL) AS evidence
       FROM supplier_payment_allocation a JOIN supplier_payment sp ON sp.company_id=a.company_id AND sp.id=a.payment_id
       LEFT JOIN supplier_payment_method pm ON pm.company_id=sp.company_id AND pm.payment_id=sp.id
      WHERE a.company_id=$1 AND a.bill_id = ANY($2)
        AND NOT EXISTS (SELECT 1 FROM settlement_reversal r WHERE r.company_id=sp.company_id AND r.kind='supplier_payment' AND r.source_id=sp.id)
      ORDER BY sp.doc_date, sp.doc_no`, [companyId, ids])).rows
  const cheques = (await tx.query<{ bill_id: string; doc_no: string; date: string; amount: string }>(
    `SELECT pa.doc_id AS bill_id, c.doc_no, to_char(c.cheque_date,'YYYY-MM-DD') AS date, pa.amount
       FROM pdc_allocation pa JOIN pdc c ON c.company_id=pa.company_id AND c.id=pa.pdc_id
      WHERE pa.company_id=$1 AND pa.doc_id = ANY($2) AND c.direction='out' AND c.status NOT IN ('Cancelled','Bounced')`, [companyId, ids])).rows
  // advances paid before the bill and set off against it, less what was released again; a credit note held as an advance has
  // no account it was paid from, so it stays "settled another way"
  const advances = (await tx.query<{ bill_id: string; doc_no: string; date: string; bank_account: string; pay_method: Method | null; amount: string; evidence: number }>(
    `SELECT u.doc_id AS bill_id, a.doc_no, to_char(a.doc_date,'YYYY-MM-DD') AS date, a.bank_account, pm.pay_method, sum(u.amount) AS amount,
            (SELECT count(*)::int FROM attachment t WHERE t.company_id=$1 AND t.doc_type='supplier_payment' AND t.doc_id=sp.id AND t.removed_at IS NULL) AS evidence
       FROM party_advance_use u JOIN party_advance a ON a.company_id=u.company_id AND a.id=u.advance_id
       LEFT JOIN supplier_payment sp ON sp.company_id=a.company_id AND a.ref = 'Payment ' || sp.doc_no
       LEFT JOIN supplier_payment_method pm ON pm.company_id=sp.company_id AND pm.payment_id=sp.id
      WHERE u.company_id=$1 AND u.doc_id = ANY($2) AND u.kind IN ('apply','release') AND a.kind='supplier' AND a.bank_account <> ''
      GROUP BY u.doc_id, a.doc_no, a.doc_date, a.bank_account, pm.pay_method, sp.id HAVING sum(u.amount) > 0
      ORDER BY a.doc_date, a.doc_no`, [companyId, ids])).rows
  return bills.map(b => {
    const parts: PaymentPart[] = []
    let cash = D(0), bank = D(0), unknown = D(0)
    for (const x of pays.filter(x => x.bill_id === b.id)) {
      const m = x.pay_method ?? acct.get(x.bank_account) ?? null
      const c = isCash(s, m)
      parts.push({ docNo: x.doc_no, date: x.date, kind: 'payment', method: m, from: x.pay_method ? 'payment' : 'account', account: x.bank_account, amount: x.amount, cash: c, evidence: x.evidence })
      if (c) cash = cash.plus(x.amount); else if (m) bank = bank.plus(x.amount); else unknown = unknown.plus(x.amount)
    }
    for (const x of advances.filter(x => x.bill_id === b.id)) {
      // left on account by a payment: how that payment was made, where it says so
      const m = x.pay_method ?? acct.get(x.bank_account) ?? null
      const c = isCash(s, m)
      parts.push({ docNo: x.doc_no, date: x.date, kind: 'advance', method: m, from: x.pay_method ? 'payment' : 'account', account: x.bank_account, amount: x.amount, cash: c, evidence: x.evidence })
      if (c) cash = cash.plus(x.amount); else if (m) bank = bank.plus(x.amount); else unknown = unknown.plus(x.amount)
    }
    for (const x of cheques.filter(x => x.bill_id === b.id)) {
      const c = isCash(s, 'cheque')
      parts.push({ docNo: x.doc_no, date: x.date, kind: 'cheque', method: 'cheque', from: 'cheque', account: null, amount: x.amount, cash: c, evidence: 0 })
      if (c) cash = cash.plus(x.amount); else bank = bank.plus(x.amount)
    }
    const total = D(b.total), paid = D(b.paid)
    const viaParts = parts.reduce((t, p) => t.plus(p.amount), D(0))
    const other = Decimal.max(D(0), paid.minus(viaParts))
    const open = Decimal.max(D(0), total.minus(paid))
    if (b.pay_intent && isCash(s, b.pay_intent)) cash = cash.plus(open)
    else if (b.pay_intent) bank = bank.plus(open)
    else unknown = unknown.plus(open)
    const net = D(b.subtotal)
    const value = s.measure === 'net' ? net : total
    const share = total.gt(0) ? Decimal.min(D(1), cash.div(total)) : D(0)
    return {
      billId: b.id, docNo: b.doc_no, supplierId: b.supplier_id, supplierName: b.supplier_name, supplierInvoiceNo: b.supplier_invoice_no, branchId: b.branch_id,
      billDate: b.bill_date, supplyDate: b.supply_date, supplyDateSet: b.supply_set, currency: b.currency, fxRate: b.fx_rate, fxTotal: b.fx_total,
      total: f2(total), net: f2(net), vat: f2(D(b.vat)), intent: b.pay_intent,
      value: f2(value), cash: f2(cash), bank: f2(bank), other: f2(other), unknown: f2(unknown),
      cashValue: f2(value.mul(share)), cashShare: share.toFixed(4), partCash: cash.gt(0) && cash.lt(total),
      parts, evidence: b.evidence,
    }
  })
}

export interface Assessed extends Supply {
  /** the cash total of the 12 months up to and including this supply's date, this supply included */
  rolling: string
  overSupply: boolean; overRolling: boolean; inForce: boolean
  vatAtRisk: string
  flags: ('over_supply' | 'over_rolling' | 'part_cash' | 'near_limit_pattern' | 'unknown')[]
}

/** Judge each supply against the limits. `history` must hold every supply from 12 months before the first one. */
export function assess(s: CashVatSettings, rows: Supply[], history: Supply[], today: string): Assessed[] {
  return rows.map(r => {
    const winFrom = addMonths(r.supplyDate, -12)
    const rolling = history.filter(h => h.supplyDate > winFrom && (h.supplyDate < r.supplyDate || (h.supplyDate === r.supplyDate && h.docNo <= r.docNo)))
      .reduce((t, h) => t.plus(h.cashValue), D(0))
    const cash = D(r.cash).gt(0)
    const inForce = r.supplyDate >= s.effectiveFrom
    const overSupply = cash && D(r.value).gt(s.supplyLimit)
    const overRolling = cash && rolling.gt(s.rollingLimit)
    // several cash supplies from the same supplier, each between 90% and 100% of the limit, within 30 days: a soft flag
    const near = (h: Supply) => D(h.cash).gt(0) && D(h.value).gte(s.supplyLimit.mul('0.9')) && D(h.value).lte(s.supplyLimit)
    const nearPattern = near(r) && history.filter(h => h.supplierId === r.supplierId && near(h) && Math.abs(Date.parse(h.supplyDate) - Date.parse(r.supplyDate)) <= 30 * 86400000).length >= 2
    const vatAtRisk = inForce && (overSupply || overRolling) ? D(r.vat).mul(r.cashShare) : D(0)
    const flags: Assessed['flags'] = []
    if (overSupply && inForce) flags.push('over_supply')
    if (overRolling && inForce) flags.push('over_rolling')
    if (r.partCash) flags.push('part_cash')
    if (nearPattern) flags.push('near_limit_pattern')
    if (D(r.unknown).gt(0)) flags.push('unknown')
    void today
    return { ...r, rolling: f2(rolling), overSupply, overRolling, inForce, vatAtRisk: f2(vatAtRisk), flags }
  })
}

/** The cash total of the 12 months up to `on`, how much room is left, and when the oldest amount in it drops out. */
export function rollingOn(s: CashVatSettings, history: Supply[], on: string) {
  const winFrom = addMonths(on, -12)
  const inWin = history.filter(h => h.supplyDate > winFrom && h.supplyDate <= on && D(h.cashValue).gt(0))
  const total = inWin.reduce((t, h) => t.plus(h.cashValue), D(0))
  const oldest = inWin.length ? inWin.map(h => h.supplyDate).sort()[0]! : null
  const pct = s.rollingLimit.gt(0) ? total.div(s.rollingLimit).mul(100) : D(0)
  return { total: f2(total), limit: f2(s.rollingLimit), headroom: f2(Decimal.max(D(0), s.rollingLimit.minus(total))), pct: pct.toFixed(1),
    level: total.gt(s.rollingLimit) ? 'over' : pct.gte(95) ? 'p95' : pct.gte(80) ? 'p80' : 'ok', oldest, oldestDropsOn: oldest ? addMonths(oldest, 12) : null, from: addMonths(on, -12) }
}

export const branchesOf = (p: Principal) => p.branches === 'all' ? null : p.branches
