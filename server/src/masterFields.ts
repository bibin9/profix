/**
 * The text boxes of a master record, checked the same way on every master (23 Dec): phone, email, TRN, IBAN, Emirates ID and
 * the rest in fieldRules.ts. The screens say it while typing; this is what refuses it. A value is checked when it is new or
 * changed, so a record saved before the rule still saves when something else on it changes.
 */
import { badRequest } from './access.js'
import { textProblem, type TextKind } from './fieldRules.js'

type Values = { [k: string]: unknown }
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
/** before: the stored record, or nothing for a new one. A phone is read with the calling code kept beside it, when there is one. */
export function checkFields(now: object, before: object | null | undefined, kinds: Readonly<Record<string, TextKind>>) {
  const n = now as Values, b = before as Values | null | undefined
  for (const [field, kind] of Object.entries(kinds)) {
    const v = text(n[field])
    if (!v || (b && v === text(b[field]) && (kind !== 'phone' || n.phoneCode === undefined || text(n.phoneCode) === text(b.phoneCode)))) continue
    const problem = textProblem(kind, v, { code: text(n.phoneCode) || text(b?.phoneCode) })
    if (problem) throw badRequest(problem)
  }
}
