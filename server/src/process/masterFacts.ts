import type { FieldId, MasterKind } from './model.js'
import type { Facts } from './engine.js'

/* Workflow Studio 3C (23 Dec): what is new or changed on a customer, a supplier or an item, in the words the rules use. It compares
   the record before and after, both read from the database the same way, so nothing of it is taken from the caller. */

export type MasterRow = Record<string, unknown>
/** What a master_change says about its record: the values in use, the values asked for, and what differs. */
export interface MasterDiff { action: 'new' | 'change'; before: MasterRow | null; after: MasterRow; fields: string[]; what: string[] }

const GROUPS: Record<'party' | 'item', Record<string, string[]>> = {
  party: {
    credit: ['creditLimit', 'creditDays', 'paymentTermsId'],
    bank: ['bankName', 'bankAccountName', 'bankAccountNo', 'iban', 'swift'],
    price: ['priceListId', 'defaultDiscount', 'customerGroupId'],
    tax: ['name', 'firstName', 'lastName', 'legalName', 'trn', 'vatTreatment', 'vatStatus', 'partyType', 'currency', 'allowedCurrencies'],
    active: ['active'],
  },
  item: {
    price: ['salePrice', 'minPrice', 'stdCost', 'units'],
    tax: ['name', 'uom', 'kind', 'taxCode'],
    active: ['active'],
  },
}
/** Read with the record, but no field of it: numbers that move by themselves, pictures, and names of other records. */
const NOT_FIELDS = new Set(['id', 'sku', 'version', 'unapproved', 'counterpartId', 'counterpartCode', 'pictureId', 'familyPictureId', 'hasVariants', 'variantOf', 'peppol', 'onStop'])

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null) || ((a ?? '') === '' && (b ?? '') === '')
/** The names of the fields that differ between two readings of a record. */
export const fieldsChanged = (before: MasterRow, after: MasterRow) => Object.keys(after).filter(k => !NOT_FIELDS.has(k) && !same(before[k], after[k]))

export function diffOf(kind: MasterKind, before: MasterRow | null, after: MasterRow): MasterDiff {
  if (!before) return { action: 'new', before: null, after, fields: [], what: ['new'] }
  const fields = fieldsChanged(before, after), groups = Object.entries(GROUPS[kind === 'item' ? 'item' : 'party'])
  return { action: 'change', before, after, fields, what: [...new Set(fields.map(f => groups.find(([, has]) => has.includes(f))?.[0] ?? 'other'))] }
}

const number = (v: unknown) => Number(v ?? 0)
/** The facts a rule can test on it. */
export function masterFacts(kind: MasterKind, m: MasterDiff): Partial<Record<FieldId, number | boolean | string[] | null>> {
  const a = m.after, limit = number(a.creditLimit), was = number(m.before?.salePrice), price = number(a.salePrice)
  if (kind === 'item') return { masterWhat: m.what, salePrice: price, priceChange: !m.before || !was ? null : Math.abs(price - was) / was * 100 }
  return { masterWhat: m.what, creditDays: number(a.creditDays), ...(kind === 'customer' ? { creditLimit: limit || null, noCreditLimit: !limit } : {}) }
}
/** How "what is new or changed" reads in a reason. */
export const WHAT_WORDS: Record<string, string> = { new: 'a new record', credit: 'the credit limit or payment terms change', bank: 'the bank details change', price: 'the prices or the discount change',
  tax: 'the name, TRN, VAT or unit changes', active: 'it is made active or inactive', other: 'the contact, address or other details change' }
