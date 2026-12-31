/** What a report calls the rows that carry nothing in a field (31 Dec, owner: "why there is a blank mentioned"). An invoice with
 *  no salesman is under "No salesman", an item with no category under "No category": one wording in every grouped report,
 *  chart and filter, never "(blank)", "Not set" or "Not tagged". Forms keep their own words for an empty choice. */
import { getLang, plainAttr, t, tf } from './i18n'

export const NO = {
  salesman: 'No salesman', salesperson: 'No salesperson', customer: 'No customer', item: 'No item', category: 'No category', group: 'No stock group', brand: 'No brand', division: 'No division', department: 'No department',
  customerType: 'No customer type', businessType: 'No business type', slab: 'No customer slab', region: 'No region', area: 'No area', city: 'No city',
  branch: 'No branch', warehouse: 'No warehouse', source: 'No source', industry: 'No industry', project: 'No project', costCentre: 'No cost centre', reason: 'No reason',
} as const
/** Labels that do not read well after "No" (No to warehouse, No by). */
const ODD: Record<string, string> = {
  'From warehouse': NO.warehouse, 'To warehouse': NO.warehouse, 'For warehouse': NO.warehouse, 'From branch': NO.branch, 'To branch': NO.branch,
  By: 'No name', 'Set against': 'Not set against a document', Late: 'Not late', 'On hold': 'Not on hold', 'Became an order': 'Not an order yet',
  'Target met': 'No target', Billable: 'Not billable', Invoiced: 'Not invoiced', 'Kept in stock': 'Not kept in stock', 'Below reorder': 'Not below reorder',
  'Approved, pending or rejected': 'No decision', 'Receivable or payable': 'No type', 'From or to': 'No type',
}
/** "Customer type" gives "No customer type"; a code such as TRN keeps its capitals. */
export const noNameOf = (label: string): string => ODD[label] ?? `No ${/^[A-Z][A-Z]/.test(label) ? label : label.charAt(0).toLowerCase() + label.slice(1)}`
/** The line that adds up a group: "No salesman total". */
export const totalName = (name: string): string => plainAttr(tf('{name} total', { name }))
/** The same in the screen's language. */
export function noName(label: string): string {
  const en = noNameOf(label), said = t(en)
  return getLang() !== 'en' && said === en ? plainAttr(tf('No {what}', { what: t(label) })) : said
}
