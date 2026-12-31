import type { Tx } from '../db.js'
import { toPlain } from '../../../src/lib/richText.js'
import { D, Decimal } from '../money.js'
import { today } from '../stock.js'
import { heldKey, wantsDues, type Due, type Money, type Policy, type PolicyVersion, type Sale, type SaleLine, type World } from './engine.js'
import type { Config, Metric, Period } from './policy.js'
import type { OwnFigure, Unit } from './logic.js'

/* What the calculation reads, from the books as they stand now. Amounts are in the company's own currency at the rate each document
   was posted at. A deleted document is not here (row security hides it), so its commission goes by itself. */

const num = (v: unknown) => D((v ?? 0) as string)
const group = <T>(rows: T[], key: (r: T) => string) => { const m = new Map<string, T[]>(); for (const r of rows) { const k = key(r), at = m.get(k); if (at) at.push(r); else m.set(k, [r]) } return m }

/** An item's categories, its own first and then each one above it. */
export async function categoryChains(tx: Tx, companyId: string) {
  const up = new Map((await tx.query<{ id: string; parent_id: string | null }>('SELECT id, parent_id FROM item_cat WHERE company_id=$1', [companyId])).rows.map(c => [c.id, c.parent_id]))
  return (id: string | null, group?: string | null) => { const out: string[] = []; for (let c = id; c && !out.includes(c); c = up.get(c) ?? null) out.push(c); return group ? [...out, group] : out }
}

/** What was paid on each invoice, and on which day. */
async function payments(tx: Tx, companyId: string, ids: string[]) {
  const q = async (sql: string) => (await tx.query(sql, [companyId, ids])).rows
  // every way an invoice gets paid. A cheque counts once it is cleared; what is reversed or taken back does not count
  const money = group(await q(`
      SELECT a.invoice_id AS id, to_char(r.doc_date,'YYYY-MM-DD') AS date, r.doc_no AS no, a.amount FROM customer_receipt_allocation a JOIN customer_receipt r ON r.company_id=a.company_id AND r.id=a.receipt_id
       WHERE a.company_id=$1 AND a.invoice_id = ANY($2) AND NOT EXISTS (SELECT 1 FROM settlement_reversal x WHERE x.company_id=r.company_id AND x.kind='customer_receipt' AND x.source_id=r.id)
      UNION ALL SELECT i.doc_id, to_char(c.cleared_on,'YYYY-MM-DD'), c.doc_no, i.amount FROM pdc_allocation i JOIN pdc c ON c.company_id=i.company_id AND c.id=i.pdc_id
       WHERE i.company_id=$1 AND i.doc_id = ANY($2) AND c.direction='in' AND c.status='Cleared'
      UNION ALL SELECT a.doc_id, to_char(a.doc_date,'YYYY-MM-DD'), a.doc_no, a.amount FROM advance_application a
       WHERE a.company_id=$1 AND a.kind='customer' AND a.doc_id = ANY($2) AND a.reverses IS NULL AND NOT EXISTS (SELECT 1 FROM advance_application z WHERE z.company_id=a.company_id AND z.reverses=a.id)
      UNION ALL SELECT i.invoice_id, to_char(c.doc_date,'YYYY-MM-DD'), c.doc_no, i.amount FROM contra_invoice i JOIN contra c ON c.company_id=i.company_id AND c.id=i.contra_id WHERE i.company_id=$1 AND i.invoice_id = ANY($2)
      ORDER BY 2, 3`), r => r.id)
  const waiting = new Map((await q(`SELECT i.doc_id AS id, sum(i.amount) AS amount FROM pdc_allocation i JOIN pdc c ON c.company_id=i.company_id AND c.id=i.pdc_id
      WHERE i.company_id=$1 AND i.doc_id = ANY($2) AND c.direction='in' AND c.status NOT IN ('Cleared','Bounced','Cancelled','Returned') GROUP BY i.doc_id`)).map(r => [r.id as string, num(r.amount)]))
  return (id: string, kept: Decimal, date: string) => {
    const paid = Decimal.max(0, kept.minus(waiting.get(id) ?? 0))
    const list: Money[] = []
    let left = paid
    for (const m of money.get(id) ?? []) { const a = Decimal.min(left, num(m.amount)); if (a.gt(0)) { list.push({ date: m.date, no: m.no, amount: a }); left = left.minus(a) } }
    // paid in a way that has no document here (the till): on the day of the last payment, or of the invoice
    if (left.gt(0)) list.push({ date: list.at(-1)?.date ?? date, no: '', amount: left })
    return { paid, money: list }
  }
}

/** Sales dated in the range, or paid in it: what was sold, returned and paid, by salesman. */
export async function loadSales(tx: Tx, companyId: string, x: { from?: string | null; to?: string | null; ids?: string[]; paidToo?: boolean } = {}): Promise<Sale[]> {
  const args: unknown[] = [companyId, x.from ?? '1900-01-01', x.to ?? '9999-12-31', x.ids ?? null]
  const PICK = `v.company_id=$1 AND NOT v.opening AND ($4::text[] IS NULL OR v.id = ANY($4)) AND (v.doc_date BETWEEN $2 AND $3${x.paidToo ? ` OR EXISTS (SELECT 1 FROM customer_receipt_allocation a JOIN customer_receipt r ON r.company_id=a.company_id AND r.id=a.receipt_id WHERE a.company_id=v.company_id AND a.invoice_id=v.id AND r.doc_date BETWEEN $2 AND $3)
      OR EXISTS (SELECT 1 FROM advance_application a WHERE a.company_id=v.company_id AND a.doc_id=v.id AND a.kind='customer' AND a.doc_date BETWEEN $2 AND $3) OR EXISTS (SELECT 1 FROM contra_invoice i JOIN contra c ON c.company_id=i.company_id AND c.id=i.contra_id WHERE i.company_id=v.company_id AND i.invoice_id=v.id AND c.doc_date BETWEEN $2 AND $3)
      OR EXISTS (SELECT 1 FROM pdc_allocation i JOIN pdc c ON c.company_id=i.company_id AND c.id=i.pdc_id WHERE i.company_id=v.company_id AND i.doc_id=v.id AND c.direction='in' AND c.cleared_on BETWEEN $2 AND $3)` : ''})`
  // group companies earn no commission, as in Sales Commissions
  const heads = (await tx.query(
    `SELECT v.id, v.doc_no AS no, to_char(v.doc_date,'YYYY-MM-DD') AS date, v.branch_id, v.customer_id, c.name AS customer, c.customer_group_id AS group_id, v.salesman_id, v.subtotal, v.total, v.paid, v.currency, v.fx_rate,
            EXISTS (SELECT 1 FROM pos_sale s WHERE s.company_id=v.company_id AND s.invoice_id=v.id) AS till,
            NOT EXISTS (SELECT 1 FROM sales_invoice e WHERE e.company_id=v.company_id AND e.customer_id=v.customer_id AND (e.doc_date, e.doc_no) < (v.doc_date, v.doc_no)) AS fresh
       FROM sales_invoice v JOIN party c ON c.company_id=v.company_id AND c.id=v.customer_id WHERE ${PICK} AND c.counterpart_id IS NULL ORDER BY v.doc_date, v.doc_no`, args)).rows
  const ids = heads.map(h => h.id as string), chain = await categoryChains(tx, companyId)
  const out: Sale[] = []
  if (ids.length) {
    const q = async (sql: string) => (await tx.query(sql, [companyId, ids])).rows
    const lines = group(await q(`SELECT l.invoice_id, l.line_no, l.sku, COALESCE(NULLIF(l.description,''), i.name) AS name, i.category, i.item_group, i.cat_id, i.brand, l.stock, l.qty, l.unit_price, l.discount, l.doc_discount, l.net, l.delivered_qty, l.delivered_value
        FROM sales_invoice_line l JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku WHERE l.company_id=$1 AND l.invoice_id = ANY($2) ORDER BY l.line_no`), r => r.invoice_id)
    const credits = group(await q(`SELECT n.invoice_id, n.id, n.subtotal, n.total FROM credit_note n WHERE n.company_id=$1 AND n.invoice_id = ANY($2)`), r => r.invoice_id)
    // the cost that came back with a return, shared over the lines of the same item by what came back on each
    const back = group(await q(`SELECT n.invoice_id, l.invoice_line_no AS line_no, l.qty, l.returned_qty, l.net,
        COALESCE((SELECT sum(s.value) FROM stock_move s WHERE s.company_id=n.company_id AND s.doc_type='CN' AND s.doc_id=n.id AND s.kind='return_in' AND s.sku=l.sku), 0) * l.returned_qty / NULLIF((SELECT sum(z.returned_qty) FROM credit_note_line z WHERE z.company_id=l.company_id AND z.credit_id=l.credit_id AND z.sku=l.sku), 0) AS cost
        FROM credit_note_line l JOIN credit_note n ON n.company_id=l.company_id AND n.id=l.credit_id WHERE l.company_id=$1 AND n.invoice_id = ANY($2)`), r => `${r.invoice_id}:${r.line_no}`)
    const shares = group(await q('SELECT invoice_id, user_id, percent FROM commission_invoice_share WHERE company_id=$1 AND invoice_id = ANY($2) ORDER BY percent DESC, user_id'), r => r.invoice_id)
    const paidOn = await payments(tx, companyId, ids)
    for (const h of heads) {
      const cn = credits.get(h.id) ?? [], net = cn.reduce((s, c) => s.minus(c.subtotal), num(h.subtotal)), due = Decimal.max(0, cn.reduce((s, c) => s.minus(c.total), num(h.total)))
      const { paid, money: list } = paidOn(h.id, num(h.paid), h.date)
      let gross = D(0), cut = D(0)
      const rows: SaleLine[] = (lines.get(h.id) ?? []).map(l => {
        const b = back.get(`${h.id}:${l.line_no}`) ?? [], qty = num(l.qty), off = b.reduce((s, x) => s.plus(x.qty), D(0)), came = b.reduce((s, x) => s.plus(x.returned_qty), D(0))
        const kept = b.reduce((s, x) => s.minus(x.net), num(l.net)), cost = b.reduce((s, x) => s.minus(x.cost ?? 0), num(l.delivered_value))
        gross = gross.plus(qty.mul(num(l.unit_price))); cut = cut.plus(num(l.discount)).plus(num(l.doc_discount))
        // profit is on what was delivered and kept, less what it cost, as in the profit reports; a service has no cost
        const rest = qty.minus(off), out = num(l.delivered_qty).minus(came), part = !l.stock || !rest.gt(0) ? D(1) : Decimal.min(1, Decimal.max(0, out.div(rest)))
        return { no: l.line_no, sku: l.sku, name: toPlain(l.name ?? ''), category: l.category ?? '', cats: chain(l.cat_id, l.item_group), brand: l.brand ?? '', qty: rest, net: kept, profit: kept.mul(part).minus(l.stock ? cost : 0).toDecimalPlaces(2), cost: l.stock ? cost : D(0) }
      })
      out.push({ kind: 'invoice', id: h.id, no: h.no, date: h.date, branchId: h.branch_id, customerId: h.customer_id, customer: h.customer, groupId: h.group_id, currency: h.currency ?? '', rate: String(h.fx_rate ?? 1),
        net, due, paid, money: list, list: gross, cut, returned: cn.reduce((s, c) => s.plus(c.subtotal), D(0)), discountPct: gross.gt(0) ? cut.div(gross).mul(100) : D(0), till: h.till, newCustomer: h.fresh,
        sellers: shares.get(h.id)?.map(s => ({ userId: s.user_id, percent: s.percent })) ?? (h.salesman_id ? [{ userId: h.salesman_id, percent: '100' }] : []), lines: rows })
    }
  }
  // a credit note without an invoice comes off the customer's own salesman, in the month of its date
  const loose = (await tx.query(`SELECT n.id, n.doc_no AS no, to_char(n.doc_date,'YYYY-MM-DD') AS date, COALESCE(n.branch_id, (SELECT b.id FROM branch b WHERE b.company_id=n.company_id ORDER BY b.id LIMIT 1)) AS branch_id, n.customer_id, c.name AS customer, c.customer_group_id AS group_id, c.salesman_id, n.subtotal, n.total, n.currency, n.fx_rate
      FROM credit_note n JOIN party c ON c.company_id=n.company_id AND c.id=n.customer_id WHERE n.company_id=$1 AND n.invoice_id IS NULL AND c.counterpart_id IS NULL AND c.salesman_id IS NOT NULL AND ($4::text[] IS NULL OR n.id = ANY($4)) AND n.doc_date BETWEEN $2 AND $3 ORDER BY n.doc_date, n.doc_no`, args)).rows
  if (loose.length) {
    const rows = group((await tx.query(`SELECT l.credit_id, COALESCE(l.line_no, 1) AS line_no, l.sku, COALESCE(NULLIF(l.description,''), i.name) AS name, i.category, i.item_group, i.cat_id, i.brand, l.qty, l.net,
        COALESCE((SELECT sum(s.value) FROM stock_move s WHERE s.company_id=l.company_id AND s.doc_type='CN' AND s.doc_id=l.credit_id AND s.kind='return_in' AND s.sku=l.sku), 0) * l.returned_qty / NULLIF((SELECT sum(z.returned_qty) FROM credit_note_line z WHERE z.company_id=l.company_id AND z.credit_id=l.credit_id AND z.sku=l.sku), 0) AS cost
        FROM credit_note_line l JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku WHERE l.company_id=$1 AND l.credit_id = ANY($2) ORDER BY 2`, [companyId, loose.map(l => l.id)])).rows, r => r.credit_id)
    for (const n of loose) out.push({ kind: 'credit', id: n.id, no: n.no, date: n.date, branchId: n.branch_id, customerId: n.customer_id, customer: n.customer, groupId: n.group_id, currency: n.currency ?? '', rate: String(n.fx_rate ?? 1),
      net: num(n.subtotal).neg(), due: num(n.total).neg(), paid: D(0), money: [], discountPct: D(0), till: false, newCustomer: false, sellers: [{ userId: n.salesman_id, percent: '100' }],
      lines: (rows.get(n.id) ?? []).map((l, i) => ({ no: i + 1, sku: l.sku, name: toPlain(l.name ?? ''), category: l.category ?? '', cats: chain(l.cat_id, l.item_group), brand: l.brand ?? '', qty: num(l.qty).neg(), net: num(l.net).neg(), profit: num(l.net).neg().plus(num(l.cost)).toDecimalPlaces(2), cost: num(l.cost).neg() })) })
  }
  return out
}

/** Every policy in use, with its versions and the periods held to one of them. */
export async function loadPolicies(tx: Tx, companyId: string, id?: string): Promise<Policy[]> {
  const heads = (await tx.query(`SELECT id, code, status, to_char(inactive_from,'YYYY-MM-DD') AS inactive_from FROM commission_policy WHERE company_id=$1 AND ${id ? 'id=$2' : `status <> 'Draft'`} ORDER BY code`, id ? [companyId, id] : [companyId])).rows
  if (!heads.length) return []
  const ids = heads.map(h => h.id)
  const vs = group((await tx.query(`SELECT policy_id, version_no, name, priority, to_char(effective_from,'YYYY-MM-DD') AS effective_from, to_char(effective_to,'YYYY-MM-DD') AS effective_to, to_char(applies_from,'YYYY-MM-DD') AS applies_from, config
      FROM commission_policy_version WHERE company_id=$1 AND policy_id = ANY($2) ORDER BY version_no`, [companyId, ids])).rows, r => r.policy_id)
  const pins = group((await tx.query(`SELECT policy_id, to_char(period_start,'YYYY-MM-DD') AS start, version_no FROM commission_period_version WHERE company_id=$1 AND policy_id = ANY($2)`, [companyId, ids])).rows, r => r.policy_id)
  return heads.map(h => ({ id: h.id, code: h.code, inactiveFrom: h.inactive_from, pinned: new Map((pins.get(h.id) ?? []).map(p => [p.start as string, p.version_no as number])),
    versions: (vs.get(h.id) ?? []).map((v): PolicyVersion => ({ no: v.version_no, name: v.name, priority: v.priority, effectiveFrom: v.effective_from, effectiveTo: v.effective_to, appliesFrom: v.applies_from, config: v.config as Config })) }))
}

const GOAL: Record<Metric, string> = { sales: 'revenue', profit: 'profit', collection: 'collections', quantity: 'quantity' }
/** Targets as they are set on Sales Targets and Forecast & Targets: a month's sales target, or a goal for the month, quarter or year. */
export async function loadTargets(tx: Tx, companyId: string): Promise<World['targetOf']> {
  const months = new Map((await tx.query(`SELECT user_id, month, amount FROM salesman_target WHERE company_id=$1`, [companyId])).rows.map(r => [`${r.user_id}:${r.month}`, num(r.amount)]))
  const standing = new Map((await tx.query(`SELECT user_id, target FROM salesman_profile WHERE company_id=$1`, [companyId])).rows.map(r => [r.user_id as string, num(r.target)]))
  const goals = (await tx.query(`SELECT scope_id, metric, period, starts, amount FROM sales_goal WHERE company_id=$1 AND scope='person' AND sku='' AND category=''`, [companyId])).rows
  const goal = (u: string, m: Metric, period: string, starts: string) => { const g = goals.find(x => x.scope_id === u && x.metric === GOAL[m] && x.period === period && x.starts === starts); return g ? num(g.amount) : null }
  return (u, metric, p) => {
    const a = p.start.slice(0, 7), y = Number(a.slice(0, 4)), first = Number(a.slice(5)), last = Number(p.end.slice(5, 7)), len = last - first + 1
    const whole = goal(u, metric, len === 1 ? 'month' : len === 3 ? 'quarter' : 'year', a)
    if (whole) return whole
    let t = D(0)
    for (let m = first; m <= last; m++) {
      const at = `${y}-${String(m).padStart(2, '0')}`
      t = t.plus((metric === 'sales' ? months.get(`${u}:${at}`) ?? standing.get(u) : goal(u, metric, 'month', at)) ?? 0)
    }
    return t.gt(0) ? t : null
  }
}

/** Teams with their members, and their manager. */
export async function loadTeams(tx: Tx, companyId: string) {
  return new Map((await tx.query(`SELECT t.id, t.manager_id, COALESCE((SELECT array_agg(m.user_id) FROM crm_team_member m WHERE m.company_id=t.company_id AND m.team_id=t.id), '{}') AS members FROM crm_team t WHERE t.company_id=$1`, [companyId])).rows
    .map(t => [t.id as string, new Set<string>([...(t.members as string[]), ...(t.manager_id ? [t.manager_id as string] : [])])]))
}

export async function loadHeld(tx: Tx, companyId: string) {
  const held = new Map<string, Set<number>>()
  for (const r of (await tx.query(`SELECT policy_id, seller_id, ref_id, ARRAY(SELECT (l->>'no')::int FROM jsonb_array_elements(detail->'lines') l) AS lines FROM commission_earning
      WHERE company_id=$1 AND policy_id IS NOT NULL AND (approved <> 0 OR settled <> 0 OR EXISTS (SELECT 1 FROM commission_sheet_line s WHERE s.company_id=commission_earning.company_id AND s.earning_id=commission_earning.id AND s.open))`, [companyId])).rows) {
    const k = heldKey(r.policy_id, r.seller_id, r.ref_id), at = held.get(k) ?? new Set<number>()
    for (const n of r.lines) at.add(n)
    held.set(k, at)
  }
  return held
}
/** The invoices the monthly plans of Sales Commissions have already paid a salesman for. */
export async function loadElsewhere(tx: Tx, companyId: string) {
  return new Set((await tx.query<{ k: string }>(`SELECT DISTINCT l.user_id || '|' || (e->>'invoiceId') AS k FROM commission_run_line l, jsonb_array_elements(l.detail) e WHERE l.company_id=$1 AND e->>'invoiceId' IS NOT NULL`, [companyId])).rows.map(r => r.k))
}

/** The figures a company enters itself, and what was entered: a month's own, or a quarter or year added up or averaged. */
export async function loadOwn(tx: Tx, companyId: string) {
  const defs = (await tx.query<{ id: string; name: string; unit: Unit; over: 'sum' | 'average' }>('SELECT id, name, unit, over FROM commission_figure WHERE company_id=$1 ORDER BY lower(name)', [companyId])).rows
  const rows = defs.length ? (await tx.query<{ figure_id: string; user_id: string; month: string; value: string }>('SELECT figure_id, user_id, month, value FROM commission_figure_value WHERE company_id=$1', [companyId])).rows : []
  const at = new Map(rows.map(r => [`${r.figure_id}|${r.user_id}|${r.month}`, num(r.value)]))
  return { defs, list: defs.map(d => ({ name: d.name, unit: d.unit })) as OwnFigure[], users: new Set(rows.map(r => r.user_id)), valueOf: (u: string, name: string, p: Period) => {
    const d = defs.find(x => x.name === name), got: Decimal[] = []
    for (let m = Number(p.start.slice(5, 7)); d && m <= Number(p.end.slice(5, 7)); m++) { const v = at.get(`${d.id}|${u}|${p.start.slice(0, 4)}-${String(m).padStart(2, '0')}`); if (v) got.push(v) }
    if (!d || !got.length) return null
    const all = got.reduce((s, v) => s.plus(v), D(0)), v = d.over === 'average' ? all.div(got.length) : all
    return d.unit === 'percent' ? v.div(100) : v
  } }
}
/** The branch commission of a period without a sale is booked to: the person's own, else the company's first. */
async function homes(tx: Tx, companyId: string) {
  return new Map((await tx.query<{ id: string; branch: string }>(`SELECT u.id, COALESCE((SELECT v.branch_id FROM sales_invoice v WHERE v.company_id=u.company_id AND v.salesman_id=u.id ORDER BY v.doc_date DESC, v.doc_no DESC LIMIT 1),
      (SELECT e.branch_id FROM employee e WHERE e.company_id=u.company_id AND e.user_id=u.id AND e.branch_id IS NOT NULL ORDER BY e.id LIMIT 1), (SELECT b.id FROM branch b WHERE b.company_id=u.company_id ORDER BY b.id LIMIT 1)) AS branch FROM app_user u WHERE u.company_id=$1`, [companyId])).rows.map(r => [r.id, r.branch]))
}
/** Every invoice still open, or paid since the day given, as money to collect. Opening invoices are here too: they are owed all the same. */
export async function loadDues(tx: Tx, companyId: string, from: string): Promise<{ dues: Due[]; limits: Map<string, Decimal> }> {
  const heads = (await tx.query(`SELECT v.id, to_char(v.doc_date,'YYYY-MM-DD') AS date, to_char(COALESCE(v.due_date, v.doc_date),'YYYY-MM-DD') AS due_date, v.branch_id, v.customer_id, c.customer_group_id AS group_id, c.credit_limit, COALESCE(v.salesman_id, c.salesman_id) AS salesman_id, v.paid,
        v.total - COALESCE((SELECT sum(n.total) FROM credit_note n WHERE n.company_id=v.company_id AND n.invoice_id=v.id), 0) AS total
       FROM sales_invoice v JOIN party c ON c.company_id=v.company_id AND c.id=v.customer_id WHERE v.company_id=$1 AND c.counterpart_id IS NULL ORDER BY v.doc_date, v.doc_no`, [companyId])).rows
  const ids = heads.map(h => h.id as string)
  if (!ids.length) return { dues: [], limits: new Map() }
  const paidOn = await payments(tx, companyId, ids), shares = group((await tx.query('SELECT invoice_id, user_id, percent FROM commission_invoice_share WHERE company_id=$1 AND invoice_id = ANY($2) ORDER BY percent DESC, user_id', [companyId, ids])).rows, r => r.invoice_id)
  const dues = heads.map((h): Due => ({ id: h.id, date: h.date, dueDate: h.due_date, branchId: h.branch_id, customerId: h.customer_id, groupId: h.group_id, amount: Decimal.max(0, num(h.total)), money: paidOn(h.id, num(h.paid), h.date).money,
    sellers: shares.get(h.id)?.map(s => ({ userId: s.user_id, percent: s.percent })) ?? (h.salesman_id ? [{ userId: h.salesman_id, percent: '100' }] : []) }))
  return { dues: dues.filter(d => d.date >= from || d.money.some(m => m.date >= from) || d.amount.gt(d.money.reduce((s, m) => s.plus(m.amount), D(0)))), limits: new Map(heads.map(h => [h.customer_id as string, num(h.credit_limit)])) }
}

/** Everything for a calculation. `policies` given (the simulator): those only, with nothing held and nothing taken elsewhere. */
export async function loadWorld(tx: Tx, companyId: string, x: { policies?: Policy[]; from?: string; to?: string } = {}): Promise<World> {
  const policies = x.policies ?? await loadPolicies(tx, companyId)
  const first = policies.flatMap(p => p.versions).reduce((a, v) => (v.effectiveFrom < a ? v.effectiveFrom : a), today())
  const old = policies.some(p => p.versions.some(v => v.config.conditions.oldInvoices))
  const held = x.policies ? new Map<string, Set<number>>() : await loadHeld(tx, companyId)
  const own = await loadOwn(tx, companyId), custom = policies.some(p => p.versions.some(v => v.config.logic)), logic = !custom ? {} : {
    own: own.list, ownOf: own.valueOf, ownUsers: own.users, branchOf: await homes(tx, companyId), ...(wantsDues(policies, own.list) ? await loadDues(tx, companyId, x.from ?? first) : {}) }
  return { policies, today: today(), ...logic, ...(x.policies ? { until: x.to ?? today() } : {}), sales: await loadSales(tx, companyId, x.from ? { from: x.from, to: x.to, paidToo: true } : { from: first, paidToo: old }),
    teams: await loadTeams(tx, companyId), targetOf: await loadTargets(tx, companyId), held, elsewhere: x.policies ? new Set() : await loadElsewhere(tx, companyId) }
}
export type { Period }
