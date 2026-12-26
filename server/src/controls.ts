/**
 * Sales & Stock Controls (26 Dec): the company-wide selling rules of Settings › Sales & Stock Controls.
 *
 * Bottom price, credit days, grace days and the highest line discount are kept with the company's features. The customer
 * rating has its own column. The credit limit and delivery without stock are rules of the sales workflow (Process Setup):
 * they are read from and written to its company setup, so each rule has one value wherever it is changed.
 * A company that never set them works as before: bottom price refused, credit days not checked, no discount limit.
 */
import { randomUUID } from 'node:crypto'
import type { Tx } from './db.js'
import { HttpError, type Principal } from './access.js'
import { D } from './money.js'
import { today } from './stock.js'
import { effective, loadCtx } from './process/engine.js'
import type { Override } from './process/model.js'
import { ensureTemplates, loadTemplate, publishDraft, type VerRow } from './process/versions.js'

export interface OwnControls { bottomPrice: 'block' | 'warn' | 'off'; creditDays: 'hold' | 'block' | 'warn' | 'off'; graceDays: number; maxLineDiscount: number }
export interface Controls extends OwnControls {
  customerRisk: 'off' | 'warn' | 'block'; freezeAfter: number
  creditLimit: 'hold' | 'block' | 'warn' | 'off'; negativeStock: 'block' | 'allow'
  /** the order over the limit goes through the approval flow of Process Setup (a kind of hold) */ creditApproval?: boolean
  /** branches and departments with a rule of their own in Process Setup */ own?: { creditLimit?: string[]; negativeStock?: string[] }
}
const USUAL: OwnControls = { bottomPrice: 'block', creditDays: 'off', graceDays: 0, maxLineDiscount: 100 }

export async function ownControls(tx: Tx, companyId: string): Promise<OwnControls> {
  const c = (await tx.query<{ c: Partial<OwnControls> | null }>(`SELECT features->'controls' AS c FROM company WHERE id=$1`, [companyId])).rows[0]?.c
  return { ...USUAL, ...c }
}

type CreditRule = NonNullable<NonNullable<Override['rules']>['creditLimit']>
const SHOWN = { block: 'hold', approval: 'hold', refuse: 'block', warn: 'warn', off: 'off' } as const satisfies Record<CreditRule, Controls['creditLimit']>
const RULE = { hold: 'block', block: 'refuse', warn: 'warn', off: 'off' } as const satisfies Record<Controls['creditLimit'], CreditRule>

export async function readControls(tx: Tx, companyId: string): Promise<Controls> {
  const own = await ownControls(tx, companyId), ctx = await loadCtx(tx, companyId)
  const c = (await tx.query<{ risk: Controls['customerRisk']; freeze: number }>('SELECT customer_risk_policy AS risk, freeze_after_days AS freeze FROM company WHERE id=$1', [companyId])).rows[0]!
  const rules = effective(ctx, 'sales', null, null).def.rules, credit = rules.creditLimit ?? 'block'
  const names = new Map((await tx.query<{ id: string; name: string }>('SELECT id, name FROM branch WHERE company_id=$1', [companyId])).rows.map(b => [b.id, b.name]))
  const apart = (k: 'creditLimit' | 'deliverNoStock') => ctx.tpls.filter(t => t.flow === 'sales' && t.scope !== 'company' && t.def.rules?.[k] !== undefined).map(t => (t.branchId ? names.get(t.branchId) : t.department) ?? '').filter(Boolean)
  const a = apart('creditLimit'), b = apart('deliverNoStock')
  return { ...own, customerRisk: c.risk, freezeAfter: c.freeze, creditLimit: SHOWN[credit], negativeStock: rules.deliverNoStock ? 'allow' : 'block',
    ...(credit === 'approval' ? { creditApproval: true } : {}), ...(a.length || b.length ? { own: { ...(a.length ? { creditLimit: a } : {}), ...(b.length ? { negativeStock: b } : {}) } } : {}) }
}

/** Change one or two rules of the company's sales setup at once, as a published version of its own with its history.
 *  A draft someone is working on is kept; the rule is changed there too unless the draft already changes it. */
export async function publishSalesRules(tx: Tx, p: Principal, rules: { creditLimit?: CreditRule; deliverNoStock?: boolean }, ip?: string) {
  await ensureTemplates(tx, p.companyId)
  const row = (await tx.query<{ id: string }>(`SELECT id FROM process_template WHERE company_id=$1 AND flow='sales' AND scope_kind='company'`, [p.companyId])).rows[0]!
  const t = await loadTemplate(tx, p.companyId, row.id, true)
  const vers = (await tx.query<VerRow>('SELECT * FROM process_version WHERE company_id=$1 AND template_id=$2', [p.companyId, t.id])).rows
  const live = vers.find(v => v.status === 'published')?.definition ?? {}
  const draft = vers.find(v => v.status === 'draft')
  const next: Override = { ...live, rules: { ...live.rules, ...rules } }
  // only one draft may stand at a time: the one being worked on steps aside while this version is published
  if (draft) await tx.query(`DELETE FROM process_version WHERE company_id=$1 AND id=$2 AND status='draft'`, [p.companyId, draft.id])
  const id = randomUUID(), no = Math.max(0, ...vers.map(v => v.version_no)) + 1
  await tx.query(`INSERT INTO process_version (company_id, id, template_id, version_no, status, definition, created_by) VALUES ($1,$2,$3,$4,'draft',$5,$6)`, [p.companyId, id, t.id, no, JSON.stringify(next), p.userId])
  await publishDraft(tx, p.companyId, t, { id, version_no: no, definition: next } as VerRow, p, 'Changed in Sales & Stock Controls', ip)
  if (draft) {
    const def = draft.definition, mine = { ...def.rules }
    for (const k of Object.keys(rules) as (keyof typeof rules)[]) if (JSON.stringify(def.rules?.[k]) === JSON.stringify(live.rules?.[k])) Object.assign(mine, { [k]: rules[k] })
    // numbered after the version just published, as a draft always is
    await tx.query(`INSERT INTO process_version (company_id, id, template_id, version_no, status, definition, note, created_by, created_at, publish_at, publish_by, publish_problem) VALUES ($1,$2,$3,$4,'draft',$5,$6,$7,$8,$9,$10,$11)`,
      [p.companyId, draft.id, t.id, no + 1, JSON.stringify({ ...def, rules: mine }), draft.note, draft.created_by, draft.created_at, draft.publish_at, draft.publish_by, draft.publish_problem])
  }
}
export const creditRuleOf = (v: Controls['creditLimit']): CreditRule => RULE[v]

/**
 * Credit days: a new sale to a customer with an invoice unpaid beyond its due date plus the grace days. Held for Finance
 * (the order stays a draft on credit hold, like one over the credit limit), refused, or allowed with a warning (returned).
 */
export async function checkCreditDays(tx: Tx, companyId: string, cust: { id: string; name: string }, own?: OwnControls): Promise<string | null> {
  const c = own ?? await ownControls(tx, companyId)
  if (c.creditDays === 'off') return null
  const late = (await tx.query<{ n: number; days: number; amount: string; no: string }>(
    `SELECT count(*)::int AS n, max($3::date - due_date)::int AS days, sum(total - paid - credited)::text AS amount, (array_agg(doc_no ORDER BY due_date, doc_no))[1] AS no
       FROM sales_invoice WHERE company_id=$1 AND customer_id=$2 AND total - paid - credited > 0.005 AND due_date < $3::date - $4::int`, [companyId, cust.id, today(), c.graceDays])).rows[0]!
  if (!late.n) return null
  const why = `${cust.name} is past their credit days: ${late.n === 1 ? `${late.no} is` : `${late.n} invoices are`} unpaid, the oldest ${late.days} days after its due date${c.graceDays ? ` (${c.graceDays} days grace)` : ''}. AED ${D(late.amount).toFixed(2)} is overdue.`
  if (c.creditDays === 'warn') return why
  if (c.creditDays === 'block') throw new HttpError(409, `${why} Collect the payment first, or ask an administrator to change the control in Settings › Sales & Stock Controls.`, 'credit_days')
  // the code of a credit hold: the order is kept, and Finance or the Owner releases it
  throw new HttpError(409, why, 'credit_limit')
}
