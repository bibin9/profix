/** The user manual, part 4 (BR-51): a short description of every business field, shown by the ? beside the field's
 *  name (src/components/FieldHelp.tsx). One registry for the whole app, keyed by a stable id made from the field's
 *  English name (helpKey), so the same field reads the same on every screen. A field whose name changes keeps its
 *  help by passing helpId to <Field>. Fields the users define themselves (category attributes, custom lists, custom
 *  fields, quality checks) get their help from their own definition: attrHelp, listHelp.
 *  Coverage is checked by tests/field-help.test.ts and listed in docs/field-help-inventory.md
 *  (npx tsx scripts/field-help-inventory.ts). */
import { FIELD_HELP_A_L } from './fieldsAtoL'
import { FIELD_HELP_M_Z } from './fieldsMtoZ'

/** The registry id of a field name: its words without a unit, currency or "(optional)" in brackets and without the
 *  required star, in lower case joined by dashes. "Rate (AED)" → rate, "Credit limit (AED, 0 = none)" → credit-limit. */
export function helpKey(label: string): string {
  return label.replace(/\*/g, '').replace(/\([^)]*\)?/g, ' ').replace(/[^A-Za-z0-9%&]+/g, ' ').trim().toLowerCase()
    .replace(/&/g, 'and').replace(/%/g, ' pct').trim().replace(/\s+/g, '-')
}

export const FIELD_HELP: Record<string, string> = { ...FIELD_HELP_A_L, ...FIELD_HELP_M_Z }

/** The help of a field, by its name or by an explicit id; null when the registry has none. */
export function fieldHelp(label: string, id?: string): { key: string; text: string } | null {
  const key = id ?? helpKey(label)
  const text = FIELD_HELP[key]
  return text ? { key, text } : null
}

/** Help for an attribute an item category asks for (BR-16, BR-19): built from how the attribute is set up. */
export function attrHelp(a: { name: string; unit?: string; kind: 'text' | 'number' | 'list'; options?: string[]; required?: boolean; filterable?: boolean; from?: string }): string {
  const what = a.kind === 'list' ? `Pick one of the values set for this category${a.options?.length ? `: ${a.options.slice(0, 6).join(', ')}${a.options.length > 6 ? ' and more' : ''}` : ''}.`
    : a.kind === 'number' ? `Type a number${a.unit ? ` in ${a.unit}` : ''}.` : 'Type the value as it should appear on documents and in searches.'
  return [`The item's ${a.name.toLowerCase()}, a property its category asks for.`, what,
    a.required ? 'Required: the item cannot be saved without it.' : 'Optional.',
    a.filterable !== false ? 'Used to filter items in the item picker and to group reports.' : '',
    a.from ? `Set on ${a.from} and shared by the items under it.` : ''].filter(Boolean).join(' ')
}
/** Help for a list the company set up itself under Settings › Lists (a custom reporting field on items or parties). */
export function listHelp(label: string): string {
  return `${label} is a list your company set up under Masters › Lists. Pick the value that applies. It is used to group and filter reports; it does not change prices, stock or the books.`
}

/** Help for a report filter box that matches words (Sales reports): what it narrows and how to clear it. */
export function filterHelp(label: string): string {
  return `Show only lines whose ${label.toLowerCase()} contains these words. Pick a suggestion or type part of it; leave blank for all.`
}

/** Words that the source scanner finds inside a label expression but that are not field names: a message shown
 *  instead of the label, or a value. Listed in the inventory as exceptions, with the reason. */
export const NOT_A_FIELD: Record<string, string> = {
  'choose': 'The blank choice at the top of a list.', 'also-working-on-it': 'A row of tick boxes for colleagues.', 'what-came-of-it': 'A row of choices that say what they are.', 'preview': 'A heading over the preview of a dashboard card.',
  'from-tally': 'A column heading: the kinds of records in Tally.', 'to-be-added': 'A column heading: how many records would be added.', 'already-here': 'A column heading: how many records are here already.',
  'name-typed': 'A column heading: the owner name that was typed on older CRM records.',
  'leads': 'A column heading: how many leads.', 'deals': 'A column heading: how many deals.', 'deals-now': 'A column heading: how many deals are in the stage.',
  'activities': 'A column heading: how many activities.', 'enquiries': 'A column heading: how many enquiries.',
  'category-added': 'A message after saving.', 'complaints-changes-not-saved-yet': 'A note beside the Save button.', 'new-category': 'The title of a popup.', 'no-team': 'A choice in a list.', 'there-is-one-with-this-name-already': 'A warning under a name.',
  'tell-the-manager-when-a-complaint-is-past-its-time': 'A tick box that says what it does.',
  'made': 'A column heading: when an automatic task was made.',
  'batches': 'A column heading: the batches to pick.', 'for-orders': 'A column heading: the orders the picked goods are for.', 'picked': 'A column heading: how many were picked.', 'shelf': 'A column heading: the shelf code.', 'to-pick': 'A column heading: how many to take from the shelf.', 'group-account': 'A column heading: the group or account on the row.',
  'approver': 'A column heading: whose approvals are passed on.', 'decides-for-them': 'A column heading: who decides while that person is away.', 'goes-to': 'A column heading: the salesperson who gets the leads of that city.',
  'by': 'A column heading: who sent the message.',
  'reviewer': 'A column heading: the score the reviewer gave.',
  'sent': 'A column heading: when the message went out.',
  'stock-entry': 'A column heading: the number of the stock entry.',
  'entry': 'A column heading: the kind of entry an item posts.', 'posts-to': 'A column heading: the account that kind of entry goes to.',
  'the-lc-was-opened-at-rate': 'A note under the rate box.',
  'save-changes': 'The button that saves an edit.', 'open-lc': 'The button that opens a letter of credit.',
  'weight-pct': 'A column heading: how much a goal counts.',
  'field': 'A column heading of what is new or changed on a record.',
  'now': 'A column heading of what is new or changed on a record.',
  'all-allocated-press-enter-or-use-this-split': 'A status message shown in place of the label once a split adds up.',
  'type-the-total-and-press-enter-to-split-it-across-your-stores': 'An instruction shown in place of the label of the store-split box.',
  'fill-in-the-required-fields': 'An error message, not a field.',
  'saved': 'A confirmation message, not a field.',
  'advance': 'A column heading in the list of advances held (party Finance block), not a field.',
  'vat-inside': 'A column heading in the list of deposits on a sales order, not a field.',
  'changed': 'A column heading in the list of a customer\'s special rates (when and by whom a rate was last set), not a field.',
  'days-overdue': 'A column heading in the outstanding statement on a customer or supplier profile, not a field; the reports explain it.',
  'outstanding': 'A column heading in the outstanding statement on a customer or supplier profile, not a field; the reports explain it.',
  'what': 'A column heading in the list of what a deposit was used for, not a field.',
  'left': 'A column heading in the list of advances held (party Finance block), not a field.',
  'template-added': 'A confirmation message, not a field.',
  'template-sent-to-meta-for-review-it-is-usually-approved-within-minutes': 'A confirmation message, not a field.',
  'no-exchange-difference': 'A result message, not a field.',
  'overdrawn-enter-it-as-minus': 'An instruction shown under the opening balance, not a field.',
  'pasted': 'A count of pasted rows, not a field.',
  'result': 'A heading over search results, not a field.',
  'enter': 'A key name inside an instruction, not a field.',
  'remove': 'A button name, not a field.',
  'split-across-stores': 'A button beside the opening stock quantity that opens the store split, not a field.',
  'remove-opening-line': 'A button name, not a field.',
  'split': 'A button name, not a field.',
  'dear-1': 'A sample line of a WhatsApp template, not a field.',
  'aed': 'A currency code shown beside an amount, not a field.',
  'doc': 'A short column heading for the document number; the document has its own help.',
  'box': 'A column heading on the VAT return: the FTA box number and name.', 'recoverable-vat': 'A column heading on the VAT return: the VAT in boxes 9 to 11.',
  'return': 'A column heading on the VAT return: the number of a filed return.', 'filed': 'A column heading on the VAT return: when it was filed.', 'paid': 'A column heading on the VAT return: when the tax was paid.',
  'output-vat': 'A column heading on the VAT return: VAT on sales.', 'input-vat': 'A column heading on the VAT return: VAT on purchases.', 'payable': 'A column heading on the VAT return: output less input VAT.',
}
