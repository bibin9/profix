import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { requirePerm, requireBranch, badRequest, forbidden, type Principal } from '../access.js'
import { D, Decimal } from '../money.js'
import { today } from '../stock.js'
import { me } from '../app.js'
import { plPlace } from '../ledgercode.js'

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const f2 = (d: Decimal) => d.toFixed(2)

interface Bal { code: string; name: string; type: string; purpose: string | null; groupId?: string | null; itemUse?: string[]; amount: Decimal }
/** Account balances from the ledger: debit minus credit, for a date range (or up to a date) and one branch or all. */
async function balances(tx: Tx, companyId: string, from: string | null, to: string, branch: string | null): Promise<Bal[]> {
  const r = await tx.query<{ code: string; name: string; type: string; purpose: string | null; group_id: string | null; item_use: string[]; net: string }>(
    `SELECT a.code, a.name, a.type, a.purpose, a.group_id, a.item_use, COALESCE(sum(l.debit - l.credit), 0) AS net
       FROM account a LEFT JOIN (journal_line l JOIN journal j ON j.company_id=l.company_id AND j.id=l.journal_id
                                  AND ($2::date IS NULL OR j.journal_date >= $2) AND j.journal_date <= $3)
         ON l.company_id=a.company_id AND l.account=a.code AND ($4::text IS NULL OR l.branch_id=$4)
      WHERE a.company_id=$1 GROUP BY a.code, a.name, a.type, a.purpose, a.group_id, a.item_use ORDER BY a.code`, [companyId, from, to, branch])
  return r.rows.map(x => ({ code: x.code, name: x.name, type: x.type, purpose: x.purpose, groupId: x.group_id, itemUse: x.item_use, amount: D(x.net) }))
}
const section = (title: string, rows: { code: string; name: string; amount: Decimal }[]) => {
  const shown = rows.filter(r => !r.amount.isZero())
  const total = shown.reduce((s, r) => s.plus(r.amount), D(0))
  return { title, rows: shown.map(r => ({ code: r.code, name: r.name, amount: f2(r.amount) })), total: f2(total), _t: total }
}
const strip = <T extends { _t: Decimal }>({ _t, ...s }: T) => s

function scope(p: Principal, q: { branch?: string }) {
  requirePerm(p, 'finance', 'view')
  if (q.branch) requireBranch(p, q.branch)
  else if (p.branches !== 'all') throw badRequest('Choose one of your branches; the whole company needs access to every branch.')
  return q.branch ?? null
}

// The UAE's emirates for VAT return box 1, from the branch's city.
const EMIRATES: [string, string, RegExp][] = [
  ['AZ', 'Abu Dhabi', /abu\s*dhabi|mussafah|al\s*ain/i], ['DU', 'Dubai', /dubai|jebel\s*ali/i], ['SH', 'Sharjah', /sharjah/i], ['AJ', 'Ajman', /ajman/i],
  ['UQ', 'Umm Al Quwain', /umm\s*al\s*quwain/i], ['RK', 'Ras Al Khaimah', /ras\s*al\s*khaimah/i], ['FU', 'Fujairah', /fujairah/i],
]
const emirateOf = (city: string) => EMIRATES.find(e => e[2].test(city))

/** Profit & Loss, Balance Sheet and the UAE VAT return (VAT 201), all from posted documents and the ledger. */
export async function reportRoutes(app: FastifyInstance) {
  const db = app.db

  /**
   * Profit & Loss for a period. The group an account is under decides where it shows (plPlace): Sales Accounts and Direct
   * Incomes are revenue, Purchase Accounts and Direct Expenses are cost of sales (by default the 5000s), other expense groups
   * are expenses. Income with no group chosen is revenue up to 4099 and other income from 4100.
   */
  app.get('/reports/profit-loss', async req => {
    const p = me(req)
    const q = z.object({ from: dateStr.optional(), to: dateStr.optional(), branch: z.string().optional() }).parse(req.query)
    const branch = scope(p, q)
    const to = q.to ?? today(), from = q.from ?? `${to.slice(0, 4)}-01-01`
    return withCompany(db, p.companyId, async tx => {
      const b = await balances(tx, p.companyId, from, to, branch)
      const place = await plPlace(tx, p.companyId)
      const at = (type: string, where: string) => b.filter(x => x.type === type && place({ ...x, groupId: x.groupId ?? null }) === where)
      const income = (x: Bal) => ({ ...x, amount: x.amount.neg() })
      const revenue = section('Revenue', at('Income', 'revenue').map(income))
      const cos = section('Cost of sales', at('Expense', 'cost'))
      const gross = revenue._t.minus(cos._t)
      const other = section('Other income', at('Income', 'other').map(income))
      const exp = section('Expenses', at('Expense', 'expense'))
      const net = gross.plus(other._t).minus(exp._t)
      return {
        from, to, branch, sections: [revenue, cos, other, exp].map(strip),
        grossProfit: f2(gross), grossMarginPct: revenue._t.isZero() ? null : Number(gross.div(revenue._t).times(100).toFixed(1)),
        netProfit: f2(net), result: net.gte(0) ? 'profit' : 'loss',
      }
    })
  })

  /**
   * Balance Sheet at a date. Profit not yet closed to retained earnings shows inside equity as
   * "Profit for the year to date" (this year) and "Earlier years' profit not closed" (before it), so the
   * sheet balances whether or not a year has been closed.
   */
  app.get('/reports/balance-sheet', async req => {
    const p = me(req)
    const q = z.object({ asOf: dateStr.optional(), branch: z.string().optional() }).parse(req.query)
    const branch = scope(p, q)
    const asOf = q.asOf ?? today(), yearStart = `${asOf.slice(0, 4)}-01-01`
    return withCompany(db, p.companyId, async tx => {
      const b = await balances(tx, p.companyId, null, asOf, branch)
      const pl = (rows: Bal[]) => rows.filter(x => x.type === 'Income' || x.type === 'Expense').reduce((s, x) => s.plus(x.amount.neg()), D(0))
      const allProfit = pl(b)
      const thisYear = pl(await balances(tx, p.companyId, yearStart, asOf, branch))
      const assets = section('Assets', b.filter(x => x.type === 'Asset'))
      const liabilities = section('Liabilities', b.filter(x => x.type === 'Liability').map(x => ({ ...x, amount: x.amount.neg() })))
      const eqRows = b.filter(x => x.type === 'Equity').map(x => ({ ...x, amount: x.amount.neg() }))
      eqRows.push({ code: '', name: "Earlier years' profit not closed", type: 'Equity', purpose: null, amount: allProfit.minus(thisYear) })
      eqRows.push({ code: '', name: 'Profit for the year to date', type: 'Equity', purpose: null, amount: thisYear })
      const equity = section('Equity', eqRows)
      const diff = assets._t.minus(liabilities._t).minus(equity._t)
      return {
        asOf, branch, sections: [assets, liabilities, equity].map(strip),
        totalAssets: assets.total, totalLiabilitiesAndEquity: f2(liabilities._t.plus(equity._t)), balanced: diff.isZero(), difference: f2(diff),
      }
    })
  })

  /**
   * UAE VAT return (form VAT 201) for a tax period, from invoices, credit notes, bills and inter-company charges with VAT dated in it,
   * and customer deposits received with VAT (less the share taken back when they are used or refunded).
   * Box 1 is split by emirate from the selling branch's city. Reverse-charge purchases appear in box 3
   * (VAT due) and box 10 (VAT recoverable). Opening balances imported from another system are left out.
   * The ledger check compares the return with the movement on the VAT accounts.
   */
  app.get('/reports/vat-return', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    if (p.branches !== 'all') throw forbidden('The VAT return covers every branch, so it needs access to all of them.')
    const q = z.object({ from: dateStr, to: dateStr }).parse(req.query)
    if (q.from > q.to) throw badRequest('The period starts after it ends.')
    return withCompany(db, p.companyId, tx => vatReturnData(tx, p.companyId, q.from, q.to))
  })

  /** The documents behind one box of the return, for whoever may see the return. */
  app.get('/reports/vat-return/documents', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    if (p.branches !== 'all') throw forbidden('The VAT return covers every branch, so it needs access to all of them.')
    const q = z.object({ from: dateStr, to: dateStr, box: z.enum(VAT_BOXES), emirate: z.string().max(10).optional() }).parse(req.query)
    if (q.from > q.to) throw badRequest('The period starts after it ends.')
    return withCompany(db, p.companyId, tx => vatBoxDocuments(tx, p.companyId, q.from, q.to, q.box, q.emirate))
  })

  /** 29 Dec (Delmon's required reports): every document in the return's figures, by its side and VAT rate. Output adds up to
   *  box 12 and input to box 13; reverse charge is in both, as in the return. */
  app.get('/reports/vat-transactions', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    if (p.branches !== 'all') throw forbidden('The VAT return covers every branch, so it needs access to all of them.')
    const q = z.object({ from: dateStr, to: dateStr }).parse(req.query)
    if (q.from > q.to) throw badRequest('The period starts after it ends.')
    return withCompany(db, p.companyId, async tx => {
      type Line = { kind: string; branch: string; doc: string; doc_id: string; doc_no: string; doc_date: string; party: string | null; trn: string | null; net: string; vat: string }
      const read = async (src: string, tax: string) => (await tx.query<Line>(
        `SELECT ${tax} AS kind, coalesce(b.name, '') AS branch, x.doc, x.doc_id, x.doc_no, to_char(x.doc_date,'YYYY-MM-DD') AS doc_date, coalesce(p.name, x.peer) AS party, p.trn, sum(x.net) AS net, sum(x.vat) AS vat
           FROM (${src}) x LEFT JOIN branch b ON b.company_id=$1 AND b.id=x.branch_id LEFT JOIN party p ON p.company_id=$1 AND p.id=x.party_id
           ${tax === 't.kind' ? 'JOIN tax_code t ON t.company_id=$1 AND t.code=x.tax_code' : ''}
          GROUP BY 1, 2, 3, 4, 5, 6, 7, 8 ORDER BY 6 DESC, 5 DESC`, [p.companyId, q.from, q.to])).rows
      const row = (side: 'output' | 'input') => (r: Line) => ({ side, kind: r.kind, doc: r.doc, id: r.doc_id, docNo: r.doc_no, date: r.doc_date, party: r.party ?? '', trn: r.trn ?? '', branch: r.branch, amount: f2(D(r.net)), vat: f2(r.kind === 'zero' || r.kind === 'exempt' ? D(0) : D(r.vat)) })
      const buys = await read(VAT_BUYS, 'x.kind')
      return { from: q.from, to: q.to, rows: [...(await read(VAT_SALES, 't.kind')).map(row('output')), ...buys.filter(r => r.kind === 'reverse').map(row('output')), ...buys.map(row('input'))] }
    })
  })
}

/** Every VAT line of a period with the document it comes from ($1 company, $2 from, $3 to). The return adds these up, and a
 *  box's list of documents is read from the same lines (26 Dec), so the list always comes to the box to the fils. */
const VAT_SALES = `
       SELECT v.branch_id, l.tax_code, l.net, l.vat, 'invoice' AS doc, v.id AS doc_id, v.doc_no, v.doc_date, v.customer_id AS party_id, NULL AS peer FROM sales_invoice v JOIN sales_invoice_line l ON l.company_id=v.company_id AND l.invoice_id=v.id
        WHERE v.company_id=$1 AND v.doc_date BETWEEN $2 AND $3 AND NOT v.opening
       UNION ALL
       SELECT v.branch_id, il.tax_code, -cl.net, -cl.vat, 'credit-note', n.id, n.doc_no, n.doc_date, n.customer_id, NULL FROM credit_note n JOIN credit_note_line cl ON cl.company_id=n.company_id AND cl.credit_id=n.id
         JOIN sales_invoice v ON v.company_id=n.company_id AND v.id=n.invoice_id
         JOIN sales_invoice_line il ON il.company_id=n.company_id AND il.invoice_id=n.invoice_id AND il.line_no=cl.invoice_line_no
        WHERE n.company_id=$1 AND n.doc_date BETWEEN $2 AND $3
       UNION ALL
       -- credit notes raised without an invoice carry their own VAT code and branch
       SELECT n.branch_id, cl.tax_code, -cl.net, -cl.vat, 'credit-note', n.id, n.doc_no, n.doc_date, n.customer_id, NULL FROM credit_note n JOIN credit_note_line cl ON cl.company_id=n.company_id AND cl.credit_id=n.id
        WHERE n.company_id=$1 AND n.invoice_id IS NULL AND n.doc_date BETWEEN $2 AND $3
       UNION ALL
       -- inter-company charges with VAT (sister companies with their own TRNs) are standard-rated supplies
       SELECT c.branch_id, 'SR', c.net, c.vat, 'interco', c.id, c.doc_no, c.doc_date, NULL, c.peer_name FROM interco_charge c WHERE c.company_id=$1 AND c.direction='out' AND c.vat > 0 AND c.doc_date BETWEEN $2 AND $3
       UNION ALL
       -- client feedback 16 Dec: a customer deposit received with VAT is a standard-rated supply when it is received ...
       SELECT a.branch_id, 'SR', a.amount - a.vat, a.vat, 'deposit', a.id, a.doc_no, a.doc_date, a.party_id, NULL FROM party_advance a WHERE a.company_id=$1 AND a.kind='customer' AND a.vat > 0 AND a.doc_date BETWEEN $2 AND $3
       UNION ALL
       -- ... and its share comes off again when the deposit is set against the invoice (which charges VAT in full) or refunded
       SELECT a.branch_id, 'SR', -(u.amount - u.vat), -u.vat, 'deposit-used', a.id, a.doc_no, u.doc_date, a.party_id, NULL FROM party_advance_use u JOIN party_advance a ON a.company_id=u.company_id AND a.id=u.advance_id
        WHERE u.company_id=$1 AND u.vat <> 0 AND u.doc_date BETWEEN $2 AND $3`
const VAT_BUYS = `
       SELECT t.kind, l.net, l.vat, b.branch_id, 'bill' AS doc, b.id AS doc_id, b.doc_no, b.doc_date, b.supplier_id AS party_id, NULL AS peer FROM purchase_bill b JOIN purchase_bill_line l ON l.company_id=b.company_id AND l.bill_id=b.id
         JOIN tax_code t ON t.company_id=b.company_id AND t.code=l.tax_code
        WHERE b.company_id=$1 AND b.doc_date BETWEEN $2 AND $3 AND NOT b.opening
       UNION ALL
       -- debit notes on purchase returns reduce the purchases and input VAT of the period they are raised in
       -- (only the part already billed; goods returned before the bill never reached the return)
       SELECT CASE WHEN s.vat_treatment = 'overseas' AND t.kind IN ('standard','exempt') THEN 'reverse' ELSE t.kind END,
              -round((rl.qty - rl.unbilled_qty) * rl.unit_price, 2), -rl.vat, r.branch_id, 'purchase-return', r.id, coalesce(r.debit_note_no, r.doc_no), r.doc_date, r.supplier_id, NULL
         FROM purchase_return r JOIN purchase_return_line rl ON rl.company_id=r.company_id AND rl.return_id=r.id
         JOIN purchase_order_line ol ON ol.company_id=r.company_id AND ol.po_id=r.po_id AND ol.line_no=rl.po_line_no
         JOIN tax_code t ON t.company_id=r.company_id AND t.code=ol.tax_code
         JOIN party s ON s.company_id=r.company_id AND s.id=r.supplier_id
        WHERE r.company_id=$1 AND r.doc_date BETWEEN $2 AND $3 AND rl.qty > rl.unbilled_qty
       UNION ALL
       -- returns without an order carry their own VAT code
       SELECT CASE WHEN s.vat_treatment = 'overseas' AND t.kind IN ('standard','exempt') THEN 'reverse' ELSE t.kind END, -rl.net, -rl.vat, r.branch_id, 'purchase-return', r.id, coalesce(r.debit_note_no, r.doc_no), r.doc_date, r.supplier_id, NULL
         FROM purchase_return r JOIN purchase_return_line rl ON rl.company_id=r.company_id AND rl.return_id=r.id
         JOIN tax_code t ON t.company_id=r.company_id AND t.code=rl.tax_code
         JOIN party s ON s.company_id=r.company_id AND s.id=r.supplier_id
        WHERE r.company_id=$1 AND r.po_id IS NULL AND r.doc_date BETWEEN $2 AND $3
       UNION ALL
       SELECT 'standard', c.net, c.vat, c.branch_id, 'interco', c.id, c.doc_no, c.doc_date, NULL, c.peer_name FROM interco_charge c WHERE c.company_id=$1 AND c.direction='in' AND c.vat > 0 AND c.doc_date BETWEEN $2 AND $3
       UNION ALL
       -- client notes 17 Dec (6.1): expense lines of manual journals with a tax code (box 9 when VAT is charged)
       SELECT t.kind, x.net, x.vat, x.branch_id, 'journal', j.source_id, j.doc_no, x.doc_date, NULL, NULL FROM journal_tax_line x JOIN journal j ON j.company_id=x.company_id AND j.id=x.journal_id JOIN tax_code t ON t.company_id=x.company_id AND t.code=x.tax_code
        WHERE x.company_id=$1 AND x.doc_date BETWEEN $2 AND $3`

/** The boxes that come from documents. Box 1 is asked for with an emirate; 8 and 11 are the totals. */
const VAT_BOXES = ['1', '3', '4', '5', '8', '9', '10', '11'] as const

/** The documents behind one box of the VAT 201 return (UAT 26 Dec: a figure could not be traced to its documents). */
export async function vatBoxDocuments(tx: Tx, companyId: string, from: string, to: string, box: (typeof VAT_BOXES)[number], emirate?: string) {
  type Line = { kind: string; branch: string; city: string; doc: string; doc_id: string; doc_no: string; doc_date: string; party: string | null; net: string; vat: string }
  const read = async (src: string, tax: string) => (await tx.query<Line>(
    `SELECT ${tax} AS kind, coalesce(b.name, '') AS branch, coalesce(b.city, '') AS city, x.doc, x.doc_id, x.doc_no, to_char(x.doc_date,'YYYY-MM-DD') AS doc_date, coalesce(p.name, x.peer) AS party, sum(x.net) AS net, sum(x.vat) AS vat
       FROM (${src}) x LEFT JOIN branch b ON b.company_id=$1 AND b.id=x.branch_id LEFT JOIN party p ON p.company_id=$1 AND p.id=x.party_id
       ${tax === 't.kind' ? 'JOIN tax_code t ON t.company_id=$1 AND t.code=x.tax_code' : ''}
      GROUP BY 1, 2, 3, 4, 5, 6, 7, 8 ORDER BY 7, 6`, [companyId, from, to])).rows
  const sale: Partial<Record<typeof box, string[]>> = { '1': ['standard'], '4': ['zero'], '5': ['exempt'], '8': ['standard', 'zero', 'exempt'] }
  const buy: Partial<Record<typeof box, string[]>> = { '3': ['reverse'], '8': ['reverse'], '9': ['standard'], '10': ['reverse'], '11': ['standard', 'reverse'] }
  const lines = [
    ...(sale[box] ? (await read(VAT_SALES, 't.kind')).filter(r => sale[box]!.includes(r.kind) && (box !== '1' || (emirateOf(r.city)?.[0] ?? '') === (emirate ?? ''))) : []),
    ...(buy[box] ? (await read(VAT_BUYS, 'x.kind')).filter(r => buy[box]!.includes(r.kind)) : []),
  ]
  // zero-rated and exempt supplies count in the amount only, as in the box
  const vatOf = (r: Line) => r.kind === 'zero' || r.kind === 'exempt' ? D(0) : D(r.vat)
  return {
    from, to, box, emirate: box === '1' ? emirate ?? '' : null,
    documents: lines.map(r => ({ doc: r.doc, id: r.doc_id, docNo: r.doc_no, date: r.doc_date, party: r.party ?? '', branch: r.branch, amount: f2(D(r.net)), vat: f2(vatOf(r)) })),
    amount: f2(lines.reduce((t, r) => t.plus(r.net), D(0))), vat: f2(lines.reduce((t, r) => t.plus(vatOf(r)), D(0))),
  }
}

/** The VAT 201 figures for a period (shared by the report and by filing). */
export async function vatReturnData(tx: Tx, companyId: string, from: string, to: string) {
  const sales = (await tx.query<{ branch: string; branch_name: string; city: string; kind: string; net: string; vat: string }>(
    `SELECT b.id AS branch, b.name AS branch_name, b.city, t.kind, sum(x.net) AS net, sum(x.vat) AS vat FROM (
${VAT_SALES}) x
       JOIN branch b ON b.company_id=$1 AND b.id=x.branch_id JOIN tax_code t ON t.company_id=$1 AND t.code=x.tax_code
     GROUP BY b.id, b.name, b.city, t.kind ORDER BY b.name`, [companyId, from, to])).rows
  const buys = (await tx.query<{ kind: string; net: string; vat: string }>(
    `SELECT kind, sum(net) AS net, sum(vat) AS vat FROM (
${VAT_BUYS}) x
      GROUP BY kind`, [companyId, from, to])).rows
  const box = () => ({ amount: D(0), vat: D(0) })
  // each emirate also keeps what each of its branches sold, so the return can show that Dubai's box 1 is every branch in
  // Dubai, not one branch (UAT 11 Dec: box 1b Dubai 147.40 beside Home's Dubai branch sales 134.40)
  type Em = { code: string; name: string; amount: Decimal; vat: Decimal; branches: Map<string, { id: string; name: string; amount: Decimal; vat: Decimal }> }
  const em = new Map<string, Em>(EMIRATES.map(([code, name]) => [code, { code, name, ...box(), branches: new Map() }]))
  const unknown: Em = { code: '', name: 'Emirate not known', ...box(), branches: new Map() }
  const zero = box(), exempt = box(), rcOut = box(), exp = box(), rcIn = box()
  const warnings: string[] = []
  for (const r of sales) {
    if (r.kind === 'standard') {
      const e = emirateOf(r.city)
      const t = e ? em.get(e[0])! : unknown
      const w = `A branch in "${r.city || 'no city'}" has standard-rated sales: set its city to an emirate.`
      if (!e && !warnings.includes(w)) warnings.push(w)
      t.amount = t.amount.plus(r.net); t.vat = t.vat.plus(r.vat)
      const br = t.branches.get(r.branch) ?? { id: r.branch, name: r.branch_name, ...box() }
      br.amount = br.amount.plus(r.net); br.vat = br.vat.plus(r.vat); t.branches.set(r.branch, br)
    } else if (r.kind === 'zero') zero.amount = zero.amount.plus(r.net)
    else if (r.kind === 'exempt') exempt.amount = exempt.amount.plus(r.net)
  }
  for (const r of buys) {
    if (r.kind === 'reverse') { rcOut.amount = rcOut.amount.plus(r.net); rcOut.vat = rcOut.vat.plus(r.vat); rcIn.amount = rcIn.amount.plus(r.net); rcIn.vat = rcIn.vat.plus(r.vat) }
    else if (r.kind === 'standard') { exp.amount = exp.amount.plus(r.net); exp.vat = exp.vat.plus(r.vat) }
  }
  const box1 = [...em.values(), ...(unknown.amount.isZero() ? [] : [unknown])]
  const outAmt = box1.reduce((s, x) => s.plus(x.amount), D(0)).plus(zero.amount).plus(exempt.amount).plus(rcOut.amount)
  const outVat = box1.reduce((s, x) => s.plus(x.vat), D(0)).plus(rcOut.vat)
  const inAmt = exp.amount.plus(rcIn.amount), inVat = exp.vat.plus(rcIn.vat)
  const out = (x: { amount: Decimal; vat: Decimal }) => ({ amount: f2(x.amount), vat: f2(x.vat) })
  // The ledger's own view of the same period, to catch anything posted outside documents.
  const led = (await tx.query<{ purpose: string; net: string }>(
    `SELECT a.purpose, sum(l.credit - l.debit) AS net FROM journal_line l JOIN journal j ON j.company_id=l.company_id AND j.id=l.journal_id
       JOIN account a ON a.company_id=l.company_id AND a.code=l.account
      WHERE l.company_id=$1 AND j.journal_date BETWEEN $2 AND $3 AND a.purpose IN ('vat_out','vat_in') GROUP BY a.purpose`, [companyId, from, to])).rows
  const ledOut = D(led.find(x => x.purpose === 'vat_out')?.net ?? 0), ledIn = D(led.find(x => x.purpose === 'vat_in')?.net ?? 0).neg()
  const outDiff = ledOut.minus(outVat), inDiff = ledIn.minus(inVat)
  if (!outDiff.isZero()) warnings.push(`VAT Output in the ledger differs from the return by AED ${f2(outDiff)}: check journals posted to the VAT accounts.`)
  if (!inDiff.isZero()) warnings.push(`VAT Input in the ledger differs from the return by AED ${f2(inDiff)}: check journals posted to the VAT accounts.`)
  const due = outVat.minus(inVat)
  return {
    from, to,
    box1: box1.map(x => ({ emirate: x.code, name: x.name, amount: f2(x.amount), vat: f2(x.vat),
      branches: [...x.branches.values()].map(b => ({ id: b.id, name: b.name, amount: f2(b.amount), vat: f2(b.vat) })) })),
    box2: { amount: '0.00', vat: '0.00', note: 'Tourist refund scheme: not used.' },
    box3: out(rcOut), box4: { amount: f2(zero.amount) }, box5: { amount: f2(exempt.amount) },
    box6: { amount: '0.00', vat: '0.00', note: 'Imports through UAE customs are in box 3 as reverse charge.' }, box7: { amount: '0.00', vat: '0.00' },
    box8: { amount: f2(outAmt), vat: f2(outVat) },
    box9: out(exp), box10: out(rcIn), box11: { amount: f2(inAmt), vat: f2(inVat) },
    box12: f2(outVat), box13: f2(inVat), box14: f2(due),
    result: due.gt(0) ? 'payable' : due.lt(0) ? 'refundable' : 'nil',
    ledger: { vatOutput: f2(ledOut), vatInput: f2(ledIn), agrees: outDiff.isZero() && inDiff.isZero() },
    warnings,
  }
}
