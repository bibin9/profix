/**
 * Customers frozen for not paying (26 Dec).
 *
 * A customer is frozen when an invoice of theirs is still unpaid a set number of days after its due date: the company's
 * number (Settings › Sales & Stock Controls), or the customer's own. Someone in Finance can also freeze one by hand.
 * It is worked out from the invoices of every branch each time, so it starts and ends by itself. While frozen no new
 * sale is saved for them; quotations, and orders already confirmed, go on. An administrator or Finance unlocks them.
 */
import type { Tx } from './db.js'
import { can, HttpError, permsCan, type Perms, type Principal } from './access.js'
import { D } from './money.js'
import { today } from './stock.js'

export interface FreezeFacts {
  /** days past due after which they are frozen; 0 = never */ after: number
  manual?: { reason: string; by: string | null; on: string }
  /** unpaid for that many days or more */ late?: { days: number; count: number; amount: string; docNo: string }
  /** unlocked up to and including this day */ until?: string; unlockedBy?: string; unlockReason?: string
  ask?: { id: string; byId: string; by: string | null; on: string; reason: string }
}

/** The facts as one SQL value on a query over `party`, so a list or a posting costs no extra trip to the database. */
export const freezeSql = () => {
  const now = `'${today()}'::date`
  const after = 'COALESCE(party.freeze_days, (SELECT fc.freeze_after_days FROM company fc WHERE fc.id=party.company_id), 0)'
  const who = (col: string) => `(SELECT fu.name FROM app_user fu WHERE fu.company_id=party.company_id AND fu.id=${col})`
  return `CASE WHEN party.kind='customer' THEN jsonb_strip_nulls(jsonb_build_object('after', ${after},
    'manual', CASE WHEN party.frozen_at IS NOT NULL THEN jsonb_build_object('reason', party.frozen_reason, 'by', ${who('party.frozen_by')}, 'on', to_char(party.frozen_at AT TIME ZONE 'Asia/Dubai', 'YYYY-MM-DD')) END,
    'late', CASE WHEN ${after} > 0 THEN (SELECT jsonb_build_object('days', max(${now} - fv.due_date), 'count', count(*), 'amount', sum(fv.total - fv.paid - fv.credited)::text, 'docNo', (array_agg(fv.doc_no ORDER BY fv.due_date, fv.doc_no))[1])
       FROM sales_invoice fv WHERE fv.company_id=party.company_id AND fv.customer_id=party.id AND fv.total - fv.paid - fv.credited > 0.005 AND fv.due_date <= ${now} - ${after} HAVING count(*) > 0) END,
    'until', CASE WHEN party.unlocked_until >= ${now} THEN to_char(party.unlocked_until, 'YYYY-MM-DD') END,
    'unlockedBy', CASE WHEN party.unlocked_until >= ${now} THEN ${who('party.unlocked_by')} END,
    'unlockReason', CASE WHEN party.unlocked_until >= ${now} THEN party.unlocked_reason END,
    'ask', (SELECT jsonb_build_object('id', fr.id, 'byId', fr.asked_by, 'by', ${who('fr.asked_by')}, 'on', to_char(fr.asked_at AT TIME ZONE 'Asia/Dubai', 'YYYY-MM-DD'), 'reason', fr.reason)
       FROM customer_unlock_request fr WHERE fr.company_id=party.company_id AND fr.customer_id=party.id AND fr.status='pending'))) END`
}

export const isFrozen = (f: FreezeFacts | null | undefined) => !!f && (!!f.manual || (!!f.late && !f.until))

/** Administrators and Finance freeze and unlock customers. */
export const mayUnlock = (p: Principal) => can(p, 'finance', 'post') || can(p, 'settings', 'create')
export const mayUnlockPerms = (perms: Perms) => permsCan(perms, 'finance', 'post') || permsCan(perms, 'settings', 'create')

export const whyFrozen = (f: FreezeFacts) => f.manual ? `frozen by ${f.manual.by ?? 'Finance'}: ${f.manual.reason.replace(/\.$/, '')}`
  : `frozen: ${f.late!.docNo} is ${f.late!.days} days past its due date (AED ${D(f.late!.amount).toFixed(2)} unpaid for ${f.after} days or more)`

/** No new sale for a frozen customer, whoever saves it: it is unlocked first, with the reason kept. */
export function refuseFrozen(c: { name: string; freeze?: FreezeFacts | null }) {
  if (isFrozen(c.freeze)) throw new HttpError(409, `${c.name} is ${whyFrozen(c.freeze!)}. No new sale can be saved until an administrator or Finance unlocks them${c.freeze!.manual ? '' : ', or they pay'}.`, 'customer_frozen')
}

/** The people who can unlock a customer. */
export async function unlockers(tx: Tx, companyId: string): Promise<string[]> {
  return (await tx.query<{ id: string; perms: Perms }>(`SELECT u.id, r.perms FROM app_user u JOIN role r ON r.company_id=u.company_id AND r.id=u.role_id WHERE u.company_id=$1 AND u.active`, [companyId])).rows
    .filter(u => mayUnlockPerms(u.perms)).map(u => u.id)
}
