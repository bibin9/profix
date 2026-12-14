/* Round 9 (UAT retest, Arabic): the lines of Home's Needs attention as whole sentences in the reader's language. A count
 * and its noun come from tCount (singular and plural in English, the Arabic count forms in Arabic, with the number first and
 * isolated), and a sentence with values in it from tf, so a number, amount or document number keeps its own direction. */
import { iso, listComma, t, tCount, tf } from '../../lib/i18n'

/** "1 overdue invoice", "3 overdue invoices"; in Arabic "فاتورة متأخرة واحدة", "3 فواتير متأخرة". */
export const attTitle = (n: number, one: string, many: string) => tCount(n, one, many)
/** "AED 5.00 past due. Oldest: OB-INV-2026-00002, 3 days." */
export const overdueDetail = (amount: string, no: string, days: number) =>
  tf('{amount} past due. Oldest: {no}, {days}.', { amount, no, days: tCount(days, 'day', 'days') })
/** The bank and cash accounts below zero, each "code name balance", joined with the comma of the reader's language. */
export const overdrawnDetail = (accounts: string[]) => `${accounts.map(a => iso(a)).join(listComma())}.`
/** "2 supplier bills due in 14 days" */
export const apDueTitle = (n: number) => `${tCount(n, 'supplier bill due', 'supplier bills due')} ${t('in 14 days')}`
export const apDueDetail = (amount: string) => tf('{amount} to pay.', { amount })
/** "1 item. Most short: C001." (it read "1 items") */
export const lowDetail = (items: number, sku: string) => tf('{items}. Most short: {sku}.', { items: tCount(items, 'item', 'items'), sku })
/** "Oldest: TRF-2026-00003, 3 days." */
export const transitDetail = (no: string, days: number) => tf('Oldest: {no}, {days}.', { no, days: days > 0 ? tCount(days, 'day', 'days') : t('dispatched today') })
/** "2 past the expected date." or "None is late." */
export const poDetail = (late: number) => (late ? tf('{n} past the expected date.', { n: late }) : t('None is late.'))
