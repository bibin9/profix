import { DEFAULT_ACCOUNTS } from '../defaults.js'
import type { FastifyInstance } from 'fastify'
import { checkPackPrices, checkPacksRound } from '../packPrices.js'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, cq, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { requirePerm, can, forbidden, notFound, badRequest, conflict, type Principal } from '../access.js'
import { freezeSql, mayUnlock } from '../freeze.js'
import { nextCode } from '../numbering.js'
import { parseDec, D } from '../money.js'
import { me } from '../app.js'
import { partyGroup } from './customergroups.js'
import { familyWords } from './variants.js'
import { baseCurrency, MAX_ALLOWED } from '../fx.js'
import { checkListValue, ensureListValue, customDef, type Entity } from '../lists.js'
import { requireBranch, canBranch, seesStockCost } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { postJournal } from '../ledger.js'
import { itemPosting, setItemLedgers, itemsOnAccount, maySetLedgers } from '../itemLedger.js'
import { LEDGER_KINDS, type LedgerKind } from '../itemLedgerKinds.js'
import { stockIn, stockItem, warehouse, checkQty, today } from '../stock.js'
import { BatchInZ } from '../batchz.js'
import { groupType, checkNatureChange } from './coa.js'
import { openingRefTaken, openingTakenMsg } from './opening.js'
import { nextLedgerCodeIn } from '../ledgercode.js'
import { fileItem, nodeFor } from '../catalogue.js'
import { nationalPhone } from '../phone.js'
import { changeMaster, newMaster } from '../process/masters.js'
import { approvedMaster } from '../process/hold.js'
import type { MasterKind } from '../process/model.js'
import { partyLink, type PartyLink } from './pricing.js'
import { checkFields } from '../masterFields.js'

/** A money or quantity field: given as text or number, kept exact, checked for range and decimals. */
const dec = (field: string, dp: number, max = '999999999999') =>
  z.union([z.string(), z.number()]).transform((v, ctx) => {
    try { return parseDec(v, field, { min: 0, max, dp }).toFixed() } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
  })
const sku = z.string().trim().toUpperCase().min(1).max(30).regex(/^[A-Z0-9][A-Z0-9._/-]*$/, 'SKU: letters, digits, dot, dash, slash')
const barcode = z.string().trim().min(4).max(40).regex(/^[A-Za-z0-9-]+$/, 'Barcode: letters, digits and dashes')
/** UAE Tax Registration Number: 15 digits. */
const trn = z.string().trim().regex(/^\d{15}$/, 'TRN must be 15 digits')
const version = z.number().int().positive()

/** Report attributes are saved only when sent, so a screen that does not show them leaves them as they are. */
async function itemAttrs(tx: Tx, companyId: string, sku: string, a: { brand?: string; division?: string; department?: string; itemType?: string }) {
  if ([a.brand, a.division, a.department, a.itemType].every(v => v === undefined)) return
  // typed values join their lists, so the next item can pick them (the lists are kept on Masters › Lists)
  for (const [l, v] of [['brand', a.brand], ['division', a.division], ['department', a.department], ['item_type', a.itemType]] as const)
    if (v) await ensureListValue(tx, companyId, l, v, v)
  await tx.query('UPDATE item SET brand=COALESCE($3,brand), division=COALESCE($4,division), department=COALESCE($5,department), item_type=COALESCE($6,item_type) WHERE company_id=$1 AND sku=$2',
    [companyId, sku, a.brand ?? null, a.division ?? null, a.department ?? null, a.itemType ?? null])
}
/** Part number, description, shelf life, serials, default units, bin, colour, finish and size. Left out = unchanged. */
async function itemDetails(tx: Tx, companyId: string, sku: string, a: { uom: string; units: { uom: string }[]; partNumber?: string; description?: string; shelfLifeDays?: number; serialTracked?: boolean; serialPrefix?: string;
  buyUom?: string | null; sellUom?: string | null; bin?: string; color?: string; finish?: string; size?: string }) {
  const ok = new Set([a.uom, ...a.units.map(u => u.uom)])
  for (const [k, v] of [['Buy in', a.buyUom], ['Sell in', a.sellUom]] as const)
    if (v && !ok.has(v)) throw badRequest(`${k}: ${v} is not the stock unit or one of the item's packs.`)
  const unit = (v: string | null | undefined) => v === undefined ? undefined : (v && v !== a.uom ? v : '')
  const cols: [string, unknown][] = [['part_number', a.partNumber], ['description', a.description], ['shelf_life_days', a.shelfLifeDays], ['serial_tracked', a.serialTracked], ['serial_prefix', a.serialPrefix],
    ['buy_uom', unit(a.buyUom)], ['sell_uom', unit(a.sellUom)], ['bin', a.bin], ['color', a.color], ['finish', a.finish], ['size', a.size]]
  const set = cols.filter(([, v]) => v !== undefined)
  if (!set.length) return
  await tx.query(`UPDATE item SET ${set.map(([c], i) => `${c}=${c === 'buy_uom' || c === 'sell_uom' ? `NULLIF($${i + 3}::text,'')` : `$${i + 3}`}`).join(', ')} WHERE company_id=$1 AND sku=$2`, [companyId, sku, ...set.map(([, v]) => v)])
}
/** An item's own ledger accounts, by kind of entry. Left out = unchanged; '' or null = the company's usual account. */
const LedgersIn = z.object(Object.fromEntries(LEDGER_KINDS.map(k => [k, z.string().trim().max(20).nullish()])) as Record<LedgerKind, z.ZodOptional<z.ZodNullable<z.ZodString>>>).partial().optional()
/**
 * Cost centre and the company's own list fields on an item or a party. Left out = unchanged; '' clears.
 * Each value must be on its list and active; a record may keep a value since deactivated.
 */
const ExtrasIn = {
  costCentre: z.string().trim().max(40).nullish(),
  attrs: z.record(z.string().regex(/^u_[a-z0-9_]{1,40}$/), z.string().trim().max(80)).optional(),
}
async function masterExtras(tx: Tx, companyId: string, table: 'item' | 'party', where: [string, string], entity: Entity,
  a: { costCentre?: string | null; attrs?: Record<string, string> }, before?: { costCentre?: string | null; attrs?: Record<string, string> | null }) {
  if (a.costCentre !== undefined) {
    const cc = a.costCentre ? (await checkListValue(tx, companyId, 'cost_centre', a.costCentre, before?.costCentre)).code : null
    await tx.query(`UPDATE ${table} SET cost_centre=$3 WHERE company_id=$1 AND ${where[0]}=$2`, [companyId, where[1], cc])
  }
  if (a.attrs) {
    const out: Record<string, string> = { ...(before?.attrs ?? {}) }
    for (const [k, v] of Object.entries(a.attrs)) {
      if (!v) { delete out[k]; continue }
      const def = await customDef(tx, companyId, k)
      if (!def) throw badRequest(`There is no list ${k}.`)
      if (out[k] !== v && (!def.active || !def.appliesTo.includes(entity))) throw badRequest(`${def.label} is not a field on ${entity === 'item' ? 'items' : entity + 's'}.`)
      out[k] = (await checkListValue(tx, companyId, k, v, before?.attrs?.[k])).code
    }
    await tx.query(`UPDATE ${table} SET attrs=$3 WHERE company_id=$1 AND ${where[0]}=$2`, [companyId, where[1], JSON.stringify(out)])
  }
}
/** File an account under a group of its own nature. */
async function accountGroup(tx: Tx, companyId: string, code: string, type: string, groupId?: string) {
  if (groupId === undefined) return
  if (groupId) {
    const t = await groupType(tx, companyId, groupId)
    if (!t) throw badRequest('Choose a group.')
    if (t !== type) throw badRequest(`This is ${type === 'Asset' || type === 'Expense' || type === 'Income' ? 'an' : 'a'} ${type.toLowerCase()} account, so it can only go under ${type.toLowerCase()} groups.`)
  }
  await tx.query('UPDATE account SET group_id=$3 WHERE company_id=$1 AND code=$2', [companyId, code, groupId || null])
}
/** The customer's price list, set from the customer form (known gap, 14 Dec: the form showed it but did not save it).
 *  Left out = unchanged, null or '' = standard selling prices. Only a change is checked: a role that cannot change price
 *  lists may still save the form, and a list since deactivated may stay where it already was. */
async function partyPriceList(tx: Tx, p: Principal, id: string, want: string | null | undefined, was?: string | null) {
  if (want === undefined) return
  const next = want || null
  if (next === (was ?? null)) return
  if (!can(p, 'sales', 'create')) throw forbidden('Only sales staff who create quotations and orders can change price lists.')
  if (next && !(await tx.query('SELECT 1 FROM price_list WHERE company_id=$1 AND id=$2 AND active', [p.companyId, next])).rowCount) throw badRequest('Price list not found.')
  await tx.query('UPDATE party SET price_list_id=$3 WHERE company_id=$1 AND id=$2', [p.companyId, id, next])
}
/** The customer's default discount % (21 Dec): left out = unchanged. Same rule as the price list: only sales staff who
 *  price quotations and orders may change it; anyone who may save the customer can save the form with it unchanged. */
async function partyDiscount(tx: Tx, p: Principal, id: string, want: string | undefined, was?: string | null) {
  if (want === undefined) return
  if (Number(want) === Number(was ?? 0)) return
  if (!can(p, 'sales', 'create')) throw forbidden('Only sales staff who create quotations and orders can change a customer\'s discount.')
  await tx.query('UPDATE party SET default_discount=$3 WHERE company_id=$1 AND id=$2', [p.companyId, id, want])
}
/** The currencies a customer may be sold in (25 Dec) or a supplier bought from in (26 Dec), three at most: left out = unchanged, empty = any. A list always holds the billing
 *  currency, also when only that is changed; one since switched off in Currencies may stay where it already was. */
async function partyCurrencies(tx: Tx, p: Principal, id: string, want: string[] | undefined, billing: string, was: string[] = []) {
  const ask = want ?? was, next: string[] = []
  if (ask.length) for (const c of new Set([billing, ...ask])) next.push(c === billing ? c : (await checkListValue(tx, p.companyId, 'currency', c, was.includes(c) ? c : undefined)).code)
  if (JSON.stringify(next) === JSON.stringify(was)) return
  // a longer list from before the limit may stay or get shorter, but takes nothing new
  if (next.length > MAX_ALLOWED && next.some(c => !was.includes(c))) throw badRequest(`Choose at most ${MAX_ALLOWED} allowed currencies, the billing currency included. Remove one first.`)
  await tx.query('UPDATE party SET allowed_currencies=$3 WHERE company_id=$1 AND id=$2', [p.companyId, id, next])
}
/** The customer's own days before they are frozen for not paying (26 Dec): left out = unchanged. Only those who may unlock
 *  customers change it, so a salesman cannot lift a freeze from the customer form; the form saves with it unchanged. */
async function partyFreezeDays(tx: Tx, p: Principal, id: string, want: number | null | undefined, was: number | null = null) {
  if (want === undefined || want === was) return
  if (!mayUnlock(p)) throw forbidden('Only an administrator or Finance can change when a customer is frozen.')
  await tx.query('UPDATE party SET freeze_days=$3 WHERE company_id=$1 AND id=$2', [p.companyId, id, want])
}
async function partyAttrs(tx: Tx, companyId: string, id: string, a: { category?: string; customerType?: string; slab?: string; department?: string; salesmanId?: string | null }) {
  // the customer's own salesman: left out = unchanged, null = none; only an active user of this company
  if (a.salesmanId !== undefined) {
    // one already on the customer stays, so a customer of someone who has left can still be edited
    if (a.salesmanId && !(await tx.query('SELECT 1 FROM party WHERE company_id=$1 AND id=$2 AND salesman_id=$3', [companyId, id, a.salesmanId])).rowCount
      && !(await tx.query('SELECT 1 FROM app_user u LEFT JOIN salesman_profile s ON s.company_id=u.company_id AND s.user_id=u.id WHERE u.company_id=$1 AND u.id=$2 AND u.active AND COALESCE(s.active, true)', [companyId, a.salesmanId])).rowCount) throw badRequest('That salesman is not an active user.')
    await tx.query('UPDATE party SET salesman_id=$3 WHERE company_id=$1 AND id=$2', [companyId, id, a.salesmanId || null])
  }
  // BRD BR-06: customer type is a master list. A type picked from the list keeps its stored code; one typed by hand
  // (an import or an older client) is added to the list, so the list stays complete; an inactive one only stays where it already was.
  if (a.customerType) {
    const r = (await tx.query<{ code: string; active: boolean }>(
      `SELECT code, active FROM list_value WHERE company_id=$1 AND list='customer_type' AND (lower(code)=lower($2) OR lower(name)=lower($2)) LIMIT 1`, [companyId, a.customerType])).rows[0]
    if (!r) await ensureListValue(tx, companyId, 'customer_type', a.customerType, a.customerType)
    else {
      const was = (await tx.query<{ customer_type: string }>('SELECT customer_type FROM party WHERE company_id=$1 AND id=$2', [companyId, id])).rows[0]?.customer_type
      if (!r.active && r.code !== was) throw badRequest(`${a.customerType} is inactive in customer types.`)
      a.customerType = r.code
    }
  }
  if ([a.category, a.customerType, a.slab, a.department].every(v => v === undefined)) return
  await tx.query('UPDATE party SET category=COALESCE($3,category), customer_type=COALESCE($4,customer_type), slab=COALESCE($5,slab), department=COALESCE($6,department) WHERE company_id=$1 AND id=$2',
    [companyId, id, a.category ?? null, a.customerType ?? null, a.slab ?? null, a.department ?? null])
}

const ItemIn = z.object({
  sku: sku.optional(), name: z.string().trim().min(1).max(200), barcode: barcode.nullish(),
  oldCode: z.string().trim().max(40).nullish().transform(v => v || null),
  batchTracked: z.boolean().default(false), hasExpiry: z.boolean().default(false),
  openingStock: z.lazy(() => OpeningIn).optional(),
  uom: z.string().trim().toUpperCase().min(1), category: z.string().trim().max(80).default(''), group: z.string().trim().max(80).default(''),
  kind: z.enum(['stock', 'service', 'nonstock']).default('stock'),
  stdCost: dec('Cost', 4).default('0'), salePrice: dec('Sale price', 4).default('0'), minPrice: dec('Minimum price', 4).default('0'),
  reorderLevel: dec('Reorder level', 4).default('0'), taxCode: z.string().trim().toUpperCase().default('SR'),
  hsCode: z.string().trim().max(20).nullish(), origin: z.string().trim().max(60).nullish(),
  // report attributes: left out = unchanged
  brand: z.string().trim().max(80).optional(), division: z.string().trim().max(80).optional(), department: z.string().trim().max(80).optional(), itemType: z.string().trim().max(80).optional(),
  units: z.array(z.object({ uom: z.string().trim().toUpperCase().min(1), factor: dec('Factor', 6), barcode: barcode.nullish(), price: dec('Pack price', 4).nullish() })).default([]),
  // further barcodes of the stock unit or a pack (30 Dec): left out = unchanged
  moreBarcodes: z.array(z.object({ uom: z.string().trim().toUpperCase().min(1), barcode })).max(200).optional(),
  // more details: left out = unchanged
  partNumber: z.string().trim().max(60).optional(), description: z.string().trim().max(2000).optional(),
  shelfLifeDays: z.number().int().min(0).max(36500).optional(), serialTracked: z.boolean().optional(), serialPrefix: z.string().trim().toUpperCase().max(20).regex(/^[A-Z0-9-]*$/, 'Serial prefix: letters, digits and dashes').optional(),
  buyUom: z.string().trim().toUpperCase().max(10).nullish(), sellUom: z.string().trim().toUpperCase().max(10).nullish(), bin: z.string().trim().max(30).optional(),
  color: z.string().trim().max(60).optional(), finish: z.string().trim().max(60).optional(), size: z.string().trim().max(60).optional(),
  // item catalogue (BR-17 to BR-19): its place in the category tree and its attribute values; left out = unchanged
  catId: z.string().trim().max(40).nullish(), spec: z.record(z.string().trim().min(1).max(40), z.string().trim().max(200)).optional(),
  ...ExtrasIn,
  ledgers: LedgersIn,
})
type ItemInT = z.infer<typeof ItemIn>

const idText = (max: number) => z.string().trim().max(max).optional()
/** BRD BR-02 (Company or Individual), BR-03 (calling code) and BR-10 (E-Invoice / Tax Fields). Every field left out keeps what is stored. */
const PartyProfileIn = {
  partyType: z.enum(['company', 'individual']).optional(), firstName: idText(100), lastName: idText(100), legalName: idText(200),
  phoneCode: z.string().trim().refine(v => v === '' || /^\+\d{1,4}$/.test(v), 'A calling code is + and 1 to 4 digits, such as +971.').optional(),
  tin: idText(40), peppolId: idText(80), partyZone: z.enum(['', 'designated_zone', 'not_applicable']).optional(), freeZoneNo: idText(40),
  dlnIssuer: idText(120), dln: idText(40), dinIssuer: idText(120), din: idText(40), agencyId: idText(40), legalAgencyId: idText(40),
  tradeLicenceNo: idText(40), agencyName: idText(200),
  // round 3 (13 Dec): titles, VAT status, Emirates ID or passport, a foreign party's tax number
  title: idText(20), contactTitle: idText(20), vatStatus: z.enum(['', 'registered', 'unregistered', 'designated_zone', 'outside']).optional(),
  idNo: idText(40), foreignTaxNo: idText(40),
  // BRD v1.3 BR-80 and BR-81: CT registration number (at most 15 characters) and trade licence expiry (blank = none)
  ctNo: z.string().trim().max(15, 'The CT registration number is at most 15 characters.').optional(),
  // a record read back and sent again carries null for "no date"; that is the same as blank
  tradeLicenceExpiry: z.string().trim().refine(v => v === '' || (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))), 'Enter the trade licence expiry as a date.').nullish().transform(v => v === null ? '' : v),
}
const PROFILE_COLS: [keyof typeof PartyProfileIn, string][] = [['partyType', 'party_type'], ['firstName', 'first_name'], ['lastName', 'last_name'], ['legalName', 'legal_name'],
  ['phoneCode', 'phone_code'], ['tin', 'tin'], ['peppolId', 'peppol_id'], ['partyZone', 'party_zone'], ['freeZoneNo', 'free_zone_no'], ['dlnIssuer', 'dln_issuer'], ['dln', 'dln'],
  ['dinIssuer', 'din_issuer'], ['din', 'din'], ['agencyId', 'agency_id'], ['legalAgencyId', 'legal_agency_id'], ['tradeLicenceNo', 'trade_licence_no'], ['agencyName', 'agency_name'],
  ['title', 'title'], ['contactTitle', 'contact_title'], ['vatStatus', 'vat_status'], ['idNo', 'id_no'], ['foreignTaxNo', 'foreign_tax_no'],
  ['ctNo', 'ct_no'], ['tradeLicenceExpiry', 'trade_licence_expiry']]
/** A date column takes a blank as "none". */
const profileSet = (c: string, i: number) => c === 'trade_licence_expiry' ? `${c}=NULLIF($${i},'')::date` : `${c}=$${i}`

const PartyIn = z.object({
  code: z.string().trim().toUpperCase().max(20).regex(/^[A-Z0-9-]*$/).optional(),
  name: z.string().trim().min(1).max(200), contact: z.string().trim().max(120).default(''),
  phone: z.string().trim().max(40).default(''), email: z.union([z.literal(''), z.string().trim().email()]).default(''),
  address: z.string().trim().max(400).default(''), address2: z.string().trim().max(200).default(''), area: z.string().trim().max(80).default(''),
  city: z.string().trim().max(80).default(''), state: z.string().trim().max(80).default(''), poBox: z.string().trim().max(20).default(''), postalCode: z.string().trim().max(20).default(''),
  country: z.string().trim().toUpperCase().length(2).default('AE'), trn: trn.nullish().or(z.literal('').transform(() => null)),
  creditDays: z.number().int().min(0).max(365).default(0), creditLimit: dec('Credit limit', 2).default('0'),
  // customers: days past due after which they are frozen (26 Dec): left out = unchanged, null = the company's setting, 0 = never
  freezeDays: z.number().int().min(0).max(3650).nullish(),
  vatTreatment: z.enum(['standard', 'zero', 'overseas']).default('standard'),
  // left out: the company's base currency for a new party, unchanged for an existing one
  currency: z.string().trim().toUpperCase().refine(v => v === '' || v.length === 3, 'Choose a currency.').default(''),
  // allowed currencies (customers 25 Dec, suppliers 26 Dec): left out = unchanged, empty = the billing currency only; the billing currency is always one of them
  allowedCurrencies: z.array(z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Choose a currency.')).max(200).optional(),
  stage: z.enum(['Lead', 'Qualified', 'Customer', 'Inactive']).nullish(),
  // customers' report attributes: left out = unchanged
  category: z.string().trim().max(80).optional(), customerType: z.string().trim().max(80).optional(), slab: z.string().trim().max(20).optional(), department: z.string().trim().max(80).optional(),
  salesmanId: z.string().trim().max(60).nullish(),
  // customers' price list (14 Dec): left out = unchanged, null or '' = standard selling prices
  priceListId: z.string().trim().max(60).nullish(),
  // customers' default discount % (21 Dec, stationery checklist 2.6): left out = unchanged; filled on each new sales line
  defaultDiscount: dec('Default discount', 2).refine(v => Number(v) >= 0 && Number(v) < 100, 'The default discount is a percentage from 0 to 99.99.').optional(),
  // customers' group for pricing (22 Dec): left out = unchanged, null or '' = none
  customerGroupId: z.string().trim().max(60).nullish(),
  // bank details (UAT 8 Dec): left out = unchanged
  // bank details: null (as read back by someone who may not see them, BRD BR-33) means not given, so what is stored stays
  bankName: z.string().trim().max(120).nullish().transform(v => v ?? undefined), bankAccountName: z.string().trim().max(200).nullish().transform(v => v ?? undefined), bankAccountNo: z.string().trim().max(40).nullish().transform(v => v ?? undefined),
  iban: z.string().trim().toUpperCase().transform(v => v.replace(/\s+/g, '')).refine(v => v === '' || /^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(v), 'An IBAN is two letters, two digits and up to 30 letters or digits, such as AE07 0331 2345 6789 0123 456.').nullish().transform(v => v ?? undefined),
  swift: z.string().trim().toUpperCase().refine(v => v === '' || /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(v), 'A SWIFT code has 8 or 11 letters and digits, such as EBILAEAD.').nullish().transform(v => v ?? undefined),
  // BRD BR-02/03/10 profile and E-Invoice / Tax Fields: left out = unchanged
  ...PartyProfileIn,
  ...ExtrasIn,
})

const AccountIn = z.object({
  code: z.string().trim().regex(/^\d{3,8}$/, 'Account code: 3 to 8 digits'), name: z.string().trim().min(1).max(120),
  type: z.enum(['Asset', 'Liability', 'Equity', 'Income', 'Expense']), bank: z.boolean().default(false),
  // the group it is filed under (a main group or one of yours, of the same nature); left out = unchanged, '' = by its code
  groupId: z.string().trim().max(40).optional(),
})

const ListQ = z.object({
  q: z.string().trim().max(100).optional(), active: z.enum(['true', 'false', 'all']).default('true'),
  limit: z.coerce.number().int().min(1).max(500).default(100), offset: z.coerce.number().int().min(0).default(0),
})
/** Customers and suppliers: the screens hold all of them, so one page may be as large as a page of the item list. */
const PartyListQ = ListQ.extend({ limit: z.coerce.number().int().min(1).max(5000).default(100) })
const activeSql = (a: string, col = 'active') => a === 'all' ? 'true' : `${col} = ${a === 'true'}`

/** Customers are CRM or Sales records; suppliers are CRM or Procurement records. */
function partyPerm(p: Principal, kind: 'customer' | 'supplier', action: 'view' | 'create') {
  const ok = can(p, 'crm', action) || can(p, kind === 'customer' ? 'sales' : 'procurement', action)
  if (!ok) throw forbidden(`Your role cannot ${action} ${kind}s.`)
}

/** A unit's further barcodes, put in order before the item is saved (the screens do the same, src/lib/barcodes.ts). Left out: the
 *  ones it has stay, except those of a pack taken off. The first of them takes the place of a unit's own barcode once that is cleared. */
function settleBarcodes(it: ItemInT, had: { uom: string; barcode: string }[] = []) {
  const sent = it.moreBarcodes, main = new Set([it.barcode, ...it.units.map(u => u.barcode)])
  const out: { uom: string; barcode: string }[] = []
  for (const b of sent ?? had) {
    const unit = b.uom === it.uom ? it : it.units.find(u => u.uom === b.uom)
    if (!unit) { if (sent) throw badRequest(`Barcode ${b.barcode}: ${b.uom} is not the stock unit or one of the item's packs.`); continue }
    if (b.barcode === unit.barcode || (!sent && main.has(b.barcode))) continue
    if (unit.barcode) out.push(b); else unit.barcode = b.barcode
  }
  it.moreBarcodes = out
}

/** Check the barcodes of an item and its units are unused by any other item, then (re)write the scanner lookup. */
async function writeBarcodes(tx: Tx, companyId: string, it: ItemInT) {
  const codes: [string, string][] = []
  if (it.barcode) codes.push([it.barcode, it.uom])
  for (const u of it.units) if (u.barcode) codes.push([u.barcode, u.uom])
  for (const b of it.moreBarcodes ?? []) codes.push([b.barcode, b.uom])
  const seen = new Set<string>()
  for (const [b] of codes) { if (seen.has(b)) throw conflict(`Barcode ${b} is used twice on this item.`); seen.add(b) }
  if (codes.length) {
    const r = await tx.query<{ barcode: string; sku: string }>(
      'SELECT barcode, sku FROM item_barcode WHERE company_id=$1 AND barcode = ANY($2) AND sku <> $3', [companyId, codes.map(c => c[0]), it.sku])
    if (r.rows[0]) throw conflict(`Barcode ${r.rows[0].barcode} already belongs to ${r.rows[0].sku}.`)
  }
  await tx.query('DELETE FROM item_barcode WHERE company_id=$1 AND sku=$2', [companyId, it.sku])
  for (const [b, u] of codes) await tx.query('INSERT INTO item_barcode (company_id, barcode, sku, uom) VALUES ($1,$2,$3,$4)', [companyId, b, it.sku, u])
}

function checkItem(it: ItemInT) {
  if (D(it.minPrice).gt(0) && D(it.salePrice).gt(0) && D(it.minPrice).gt(it.salePrice))
    throw badRequest('Minimum price cannot be above the sale price.')
  const seen = new Set([it.uom])
  for (const u of it.units) {
    if (seen.has(u.uom)) throw badRequest(`Unit ${u.uom} is listed twice.`)
    seen.add(u.uom)
    if (D(u.factor).lte(0)) throw badRequest(`Factor for ${u.uom} must be more than zero.`)
  }
  if (it.kind !== 'stock' && D(it.reorderLevel).gt(0)) throw badRequest('Only stock items have a reorder level.')
  if (it.hasExpiry && !it.batchTracked) throw badRequest('Expiry dates are kept per batch: turn on batch tracking for this item.')
  if (it.batchTracked && it.kind !== 'stock') throw badRequest('Only stock items can be tracked by batch.')
  if (it.serialTracked && it.kind !== 'stock') throw badRequest('Only stock items can be tracked by serial number.')
}

const ITEM_COLS = `i.sku, i.name, i.barcode, i.uom, i.category, i.item_group AS "group", i.kind, i.std_cost AS "stdCost", i.sale_price AS "salePrice",
  i.min_price AS "minPrice", i.reorder_level AS "reorderLevel", i.tax_code AS "taxCode", i.hs_code AS "hsCode", i.origin, i.old_code AS "oldCode", i.batch_tracked AS "batchTracked", i.has_expiry AS "hasExpiry", i.active, i.version, i.unapproved,
  i.brand, i.division, i.department, i.item_type AS "itemType", i.part_number AS "partNumber", i.description, i.shelf_life_days AS "shelfLifeDays", i.serial_tracked AS "serialTracked",
  i.serial_prefix AS "serialPrefix", i.buy_uom AS "buyUom", i.sell_uom AS "sellUom", i.bin, i.color, i.finish, i.size, i.cost_centre AS "costCentre", i.attrs, i.paper, i.ledgers,
  COALESCE((SELECT json_agg(json_build_object('uom', b.uom, 'barcode', b.barcode) ORDER BY b.uom, b.barcode) FROM item_barcode b WHERE b.company_id=i.company_id AND b.sku=i.sku AND b.barcode IS DISTINCT FROM i.barcode
    AND NOT EXISTS (SELECT 1 FROM item_unit bu WHERE bu.company_id=b.company_id AND bu.sku=b.sku AND bu.barcode=b.barcode)), '[]') AS "moreBarcodes",
  i.cat_id AS "catId", i.spec, i.has_variants AS "hasVariants", i.variant_of AS "variantOf",
  (SELECT pp.id FROM item_picture pp WHERE pp.company_id=i.company_id AND pp.sku=i.sku AND pp.removed_at IS NULL) AS "pictureId",
  (SELECT pp.id FROM item_picture pp WHERE pp.company_id=i.company_id AND pp.sku=i.variant_of AND pp.removed_at IS NULL) AS "familyPictureId"`

async function readItem(tx: Tx, companyId: string, s: string) {
  const r = await tx.query(`SELECT ${ITEM_COLS} FROM item i WHERE company_id=$1 AND sku=$2`, [companyId, s])
  if (!r.rows[0]) return null
  const u = await tx.query('SELECT uom, factor, barcode, price FROM item_unit WHERE company_id=$1 AND sku=$2 ORDER BY factor', [companyId, s])
  return { ...r.rows[0], units: u.rows }
}

/** A party's bank details; a field left out of the request keeps what is stored. */
async function partyBank(tx: Tx, companyId: string, id: string, b: { bankName?: string; bankAccountName?: string; bankAccountNo?: string; iban?: string; swift?: string }) {
  if ([b.bankName, b.bankAccountName, b.bankAccountNo, b.iban, b.swift].every(v => v === undefined)) return
  await tx.query(`UPDATE party SET bank_name=COALESCE($3, bank_name), bank_account_name=COALESCE($4, bank_account_name), bank_account_no=COALESCE($5, bank_account_no),
                    iban=COALESCE($6, iban), swift=COALESCE($7, swift) WHERE company_id=$1 AND id=$2`,
    [companyId, id, b.bankName ?? null, b.bankAccountName ?? null, b.bankAccountNo ?? null, b.iban ?? null, b.swift ?? null])
}

/** A party's bank details only for those who see finance: they pay suppliers and refund customers. Others still enter them
 *  on a new or changed party (a field they leave out keeps what is stored), but do not read them back (BRD BR-33). */
const BANK_KEYS = ['bankName', 'bankAccountName', 'bankAccountNo', 'iban', 'swift'] as const
function maskBank<T extends Record<string, unknown> | undefined>(p: Principal, row: T): T {
  if (!row || can(p, 'finance', 'view')) return row
  const out: Record<string, unknown> = { ...row }
  for (const k of BANK_KEYS) if (k in out) out[k] = null
  return out as T
}

/** Save the profile and tax fields given; the rest keep what is stored. An individual needs a first name; a Designated Zone company needs its Free Zone Number. */
async function partyProfile(tx: Tx, companyId: string, id: string, b: Partial<Record<keyof typeof PartyProfileIn, string>>, kind: 'customer' | 'supplier', before?: { tradeLicenceExpiry?: string | null; partyType?: string | null; country?: string | null }) {
  const given = PROFILE_COLS.filter(([k]) => b[k] !== undefined)
  if (given.length)
    await tx.query(`UPDATE party SET ${given.map(([, c], i) => profileSet(c, i + 3)).join(', ')} WHERE company_id=$1 AND id=$2`, [companyId, id, ...given.map(([k]) => b[k])])
  const r = (await tx.query<{ party_type: string; first_name: string; party_zone: string; free_zone_no: string }>(
    'SELECT party_type, first_name, party_zone, free_zone_no FROM party WHERE company_id=$1 AND id=$2', [companyId, id])).rows[0]
  if (!r) return
  if (r.party_type === 'individual' && !r.first_name) throw badRequest('Enter the first name of this individual.')
  if (r.party_type !== 'individual' && r.party_zone === 'designated_zone' && !r.free_zone_no) throw badRequest('Enter the Free Zone Number: it is needed for a Designated Zone party.')
  // round 3 (13 Dec): the form sends the VAT status, and it decides what must be filled in. Saves that leave it out
  // (imports, the linked record on the other side, older screens) are checked as before.
  if (b.vatStatus) await vatStatusRules(tx, companyId, id, kind, before)
  if (b.title !== undefined) await titleOnList(tx, companyId, b.title, b.contactTitle)
}

/** The fields a VAT status needs, read back after the save so a field left out of the request counts as stored. */
async function vatStatusRules(tx: Tx, companyId: string, id: string, kind: 'customer' | 'supplier', before?: { tradeLicenceExpiry?: string | null; partyType?: string | null; country?: string | null }) {
  const r = (await tx.query<{ vat_status: string; party_type: string; country: string; trn: string | null; address: string; state: string; city: string; trade_licence_no: string; free_zone_no: string; title: string; contact: string | null; email: string | null; licence_expiry: string | null }>(
    'SELECT vat_status, party_type, country, trn, address, state, city, trade_licence_expiry::text AS licence_expiry, trade_licence_no, free_zone_no, title, contact, email FROM party WHERE company_id=$1 AND id=$2', [companyId, id])).rows[0]
  if (!r) return
  const s = r.vat_status
  const miss: string[] = []
  if (r.party_type === 'individual' && !r.title) miss.push('Title')
  // 25 Dec: every document to a customer prints their contact person, phone, email and address
  if (kind === 'customer' && r.party_type !== 'individual' && !r.contact?.trim()) miss.push('Contact person')
  if (kind === 'customer' && !r.email?.trim()) miss.push('Email')
  if (s === 'outside' && r.country === 'AE') throw badRequest(`Choose the ${kind}'s country: "Outside UAE" needs a country other than the UAE.`)
  if (s !== 'outside' && r.country !== 'AE') throw badRequest(`A ${kind} in another country is "Outside UAE" for VAT.`)
  // 26 Dec: tax details are asked of companies only. A person may give a TRN (it is still checked), but none is required
  const taxed = r.party_type !== 'individual' && (s === 'registered' || s === 'designated_zone')
  if ((s === 'registered' || s === 'designated_zone') && r.trn && !/^1\d{14}$/.test(r.trn)) throw badRequest('A UAE TRN is 15 digits starting with 1.')
  if (taxed) {
    if (!r.trn) miss.push('TRN')
    if (!r.address.trim()) miss.push('Address line 1')
    if (!r.state.trim()) miss.push('Emirate')
  }
  if (taxed && s === 'designated_zone' && !r.free_zone_no) miss.push('Free Zone Number')
  if (s === 'unregistered') {
    if (r.trn) throw badRequest(`A ${kind} not registered for VAT has no TRN. Clear the TRN, or choose "UAE, VAT registered".`)
    if (r.party_type !== 'individual' && !r.trade_licence_no) miss.push('Trade licence number')
  }
  // 26 Dec: expiry alerts need the date, so a UAE company gives its trade licence expiry. A record saved before this
  // without one can still take other changes (its form and the alerts ask for the date), but a date on file is never cleared
  if (s !== 'outside' && r.party_type !== 'individual' && !r.licence_expiry && (!before || before.tradeLicenceExpiry || before.partyType === 'individual' || (before.country ?? 'AE') !== 'AE')) miss.push('Trade licence expiry')
  if ((s === 'outside' || (kind === 'customer' && !taxed)) && !r.address.trim()) miss.push('Address line 1')
  if (!r.city.trim()) miss.push('City')
  if (miss.length) throw badRequest(`Fill in the required fields: ${miss.join(', ')}.`)
}
/** A title picked on the form must be on the Titles list (any title is fine for a record saved before the list). */
async function titleOnList(tx: Tx, companyId: string, ...titles: (string | undefined)[]) {
  for (const t of titles) if (t) await checkListValue(tx, companyId, 'title', t)
}
/** The VAT treatment follows the VAT status the form sends: zero-rated for a customer outside the UAE, reverse charge
 *  for a supplier outside it, standard otherwise. Without a VAT status the treatment is as sent (imports, older screens). */
function vatFromStatus<T extends { vatStatus?: string; vatTreatment: 'standard' | 'zero' | 'overseas' }>(kind: 'customer' | 'supplier', b: T): T {
  if (!b.vatStatus) return b
  return { ...b, vatTreatment: b.vatStatus === 'outside' ? (kind === 'customer' ? 'zero' : 'overseas') : 'standard' }
}

const PARTY_COLS = `id, kind, code, name, contact, phone, email, address, address2, area, city, state, po_box AS "poBox", postal_code AS "postalCode", country, trn, credit_days AS "creditDays", credit_limit AS "creditLimit", freeze_days AS "freezeDays",
  vat_treatment AS "vatTreatment", currency, allowed_currencies AS "allowedCurrencies", stage, active, version, counterpart_id AS "counterpartId", category, customer_type AS "customerType", slab, department, salesman_id AS "salesmanId", cost_centre AS "costCentre", attrs, price_list_id AS "priceListId", default_discount AS "defaultDiscount", customer_group_id AS "customerGroupId", payment_terms_id AS "paymentTermsId",
  bank_name AS "bankName", bank_account_name AS "bankAccountName", bank_account_no AS "bankAccountNo", iban, swift,
  party_type AS "partyType", first_name AS "firstName", last_name AS "lastName", legal_name AS "legalName", phone_code AS "phoneCode",
  tin, peppol_id AS "peppolId", party_zone AS "partyZone", free_zone_no AS "freeZoneNo", dln_issuer AS "dlnIssuer", dln, din_issuer AS "dinIssuer", din,
  agency_id AS "agencyId", legal_agency_id AS "legalAgencyId", trade_licence_no AS "tradeLicenceNo", agency_name AS "agencyName",
  title, contact_title AS "contactTitle", vat_status AS "vatStatus", id_no AS "idNo", foreign_tax_no AS "foreignTaxNo",
  ct_no AS "ctNo", to_char(trade_licence_expiry, 'YYYY-MM-DD') AS "tradeLicenceExpiry",
  (SELECT x.code FROM party x WHERE x.company_id=party.company_id AND x.id=party.counterpart_id) AS "counterpartCode", unapproved,
  merged_into AS "mergedInto", to_char(merged_on, 'YYYY-MM-DD') AS "mergedOn"`

/** What a customer and its linked supplier share: who they are and where. Terms, VAT and limits stay per side. */
/**
 * A TRN belongs to one customer and one supplier (the same company on both sides is fine). A second
 * customer, or a second supplier, with the same TRN is refused. On an edit the check runs only when the
 * TRN changes, so records that already shared one before this check can still be edited (11 Dec).
 */
async function trnFree(tx: Tx, companyId: string, kind: string, trn: string | null | undefined, selfId?: string) {
  if (!trn) return
  // two saves at once with the same TRN wait for each other here
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`party-trn:${companyId}:${kind}:${trn}`])
  const r = (await tx.query<{ code: string; name: string }>(
    `SELECT code, name FROM party WHERE company_id=$1 AND kind=$2 AND trn=$3 AND id <> $4 AND merged_into IS NULL ORDER BY code LIMIT 1`,
    [companyId, kind, trn, selfId ?? ''])).rows[0]
  if (r) throw conflict(`TRN ${trn} is already on ${kind} ${r.code} · ${r.name}. Open that ${kind} instead of adding it again.`)
}
/** PF8-009: a UAE customer or supplier has a UAE TRN (15 digits starting with 1) however it is saved: on its form, by an import
 *  or through the API. Checked when the number is new or changed, or when the record becomes a UAE one, so a record kept from
 *  before the rule still saves when something else on it changes. A company outside the UAE keeps its own country's numbers. */
const STANDARD_CODES = new Set(DEFAULT_ACCOUNTS.map(a => a.code))
export async function uaeTrn(tx: Tx, companyId: string, b: { country: string; trn?: string | null }, before?: { country: string; trn: string | null }) {
  if (!b.trn || b.country !== 'AE') return
  const home = (await tx.query<{ country: string }>('SELECT country FROM company WHERE id=$1', [companyId])).rows[0]?.country
  if ((home ?? 'AE').toUpperCase() === 'AE') checkFields({ trn: b.trn }, before?.country === 'AE' ? before : null, { trn: 'trn' })
}
const SHARED = ['name', 'contact', 'phone', 'email', 'address', 'address2', 'area', 'city', 'state', 'po_box', 'postal_code', 'country', 'trn'] as const

/** Batch tracking must be on for the company, and can be switched on or off for an item only while it has no stock. */
async function batchRules(tx: Tx, companyId: string, it: { sku: string; batchTracked: boolean; hasExpiry: boolean }, before?: { batchTracked: boolean; hasExpiry: boolean }) {
  if (it.batchTracked && !before?.batchTracked) {
    const on = (await tx.query<{ batch_tracking: boolean }>('SELECT batch_tracking FROM company WHERE id=$1', [companyId])).rows[0]?.batch_tracking
    if (!on) throw badRequest('Batch and expiry tracking is off for this company. Turn it on in settings first.')
  }
  if (before && before.batchTracked !== it.batchTracked) {
    const q = (await tx.query<{ qty: string }>('SELECT qty FROM item_cost WHERE company_id=$1 AND sku=$2', [companyId, it.sku])).rows[0]?.qty
    if (q && D(q).gt(0)) throw conflict(`${it.sku} has stock. Batch tracking can be changed only when it has none.`)
  }
}

/** Category and group must be on their lists (a group under its category); a record may keep a value that was since deactivated. */
async function itemLists(tx: Tx, companyId: string, it: { category: string; group: string }, before?: { category: string; group: string }) {
  if (it.category) it.category = (await checkListValue(tx, companyId, 'item_category', it.category, before?.category)).code
  if (it.group) {
    const g = await checkListValue(tx, companyId, 'item_group', it.group, before?.group)
    if (g.parent && it.category && g.parent !== it.category) throw badRequest(`${g.code} is a group under ${g.parent}, not ${it.category}.`)
    it.group = g.code
  }
}
async function oldCodeFree(tx: Tx, companyId: string, oldCode: string | null, sku?: string) {
  if (!oldCode) return
  const r = (await tx.query('SELECT sku FROM item WHERE company_id=$1 AND lower(old_code)=lower($2) AND sku IS DISTINCT FROM $3', [companyId, oldCode, sku ?? null])).rows[0]
  if (r) throw conflict(`Old code ${oldCode} is already used by ${r.sku}.`)
}
/** Country, currency and city must be on their lists. */
async function partyLists(tx: Tx, companyId: string, b: { country: string; currency: string; city: string }, before?: { country: string; currency: string; city: string }) {
  b.country = (await checkListValue(tx, companyId, 'country', b.country, before?.country)).code
  if (!b.currency) b.currency = before?.currency ?? await baseCurrency(tx, companyId)
  b.currency = (await checkListValue(tx, companyId, 'currency', b.currency, before?.currency)).code
  if (b.city) b.city = (await checkListValue(tx, companyId, 'city', b.city, before?.city)).code
}

/**
 * Opening stock entered on the item: one total, optionally split across stores (the popup on the quantity).
 * Without a split it all goes to the user's only store; with several stores the split is needed.
 * Each store gets an opening stock document; Dr Inventory, Cr Opening Balance Equity.
 */
export const OpeningIn = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), qty: dec('Opening quantity', 4), unitCost: dec('Opening cost', 4),
  // each store may carry its own rate (UAT 8 Dec: stores at different rates were averaged into one); left out = unitCost
  stores: z.array(z.object({ wh: z.string().min(1), qty: dec('Store quantity', 4), unitCost: dec('Store rate', 4).optional(), batches: z.array(BatchInZ).max(200).optional() })).max(100).optional(),
  batches: z.array(BatchInZ).max(200).optional(),
})
export async function postOpening(tx: Tx, p: Principal, sku: string, o: z.infer<typeof OpeningIn>, ip?: string) {
  if (!can(p, 'inventory', 'post')) throw forbidden('Your role cannot enter opening stock.')
  await approvedMaster(tx, p.companyId, 'item', sku)
  const it = await stockItem(tx, p.companyId, sku)
  const total = D(o.qty)
  if (total.lte(0)) throw badRequest('Enter the opening quantity.')
  checkQty(total, it.decimals, sku)
  const date = o.date ?? today()
  if (date > today()) throw badRequest('The date cannot be in the future.')
  let stores: { wh: string; qty: ReturnType<typeof D>; unitCost?: string; batches?: typeof o.batches }[] | undefined = o.stores?.map(x => ({ wh: x.wh, qty: D(x.qty), unitCost: x.unitCost, batches: x.batches }))
  if (!stores?.length) {
    const mine = (await tx.query<{ id: string; branch_id: string }>('SELECT id, branch_id FROM warehouse WHERE company_id=$1 AND active ORDER BY id', [p.companyId])).rows.filter(w => canBranch(p, w.branch_id))
    if (mine.length !== 1) throw badRequest('Choose the store for the opening stock, or split it across stores.')
    stores = [{ wh: mine[0]!.id, qty: total, batches: o.batches }]
  }
  const seen = new Set<string>()
  let sum = D(0)
  for (const st of stores) {
    if (seen.has(st.wh)) throw badRequest(`${st.wh} is listed twice.`)
    seen.add(st.wh)
    if (st.qty.lte(0)) throw badRequest('Each store needs a quantity.')
    checkQty(st.qty, it.decimals, sku)
    sum = sum.plus(st.qty)
  }
  if (!sum.eq(total)) throw badRequest(`The stores add up to ${sum.toFixed()}, but the opening quantity is ${total.toFixed()}.`)
  const docs = []
  for (const st of [...stores].sort((a, b) => a.wh < b.wh ? -1 : 1)) {
    const w = await warehouse(tx, p.companyId, st.wh)
    requireBranch(p, w.branchId)
    const id = randomUUID()
    const docNo = await nextDocNo(tx, p.companyId, 'OPN', date)
    await tx.query(`INSERT INTO stock_adjustment (company_id, id, doc_no, doc_date, wh, reason, notes, posted_by) VALUES ($1,$2,$3,$4,$5,'opening',$6,$7)`,
      [p.companyId, id, docNo, date, w.id, `Opening stock entered on item ${sku}`, p.userId])
    const rate = D(st.unitCost ?? o.unitCost)
    const r = await stockIn(tx, { companyId: p.companyId, userId: p.userId, date, docType: 'OPN', docId: id, docNo }, { sku, wh: w.id, qty: st.qty, unitCost: rate, kind: 'opening', newStock: true, batches: st.batches })
    await tx.query('INSERT INTO stock_adjustment_line (company_id, adjustment_id, line_no, sku, qty, unit_cost) VALUES ($1,$2,1,$3,$4,$5)', [p.companyId, id, sku, st.qty.toFixed(4), rate.toFixed(4)])
    const led = await itemPosting(tx, p.companyId, [sku])
    await postJournal(tx, { companyId: p.companyId, userId: p.userId, date, branchId: w.branchId, sourceType: 'stock_adjustment', sourceId: id,
      narration: `Opening stock ${docNo}: ${sku} at ${w.name}`, lines: [{ ...led.to('inventory', sku), debit: r.value }, { purpose: 'opening', credit: r.value }] })
    await audit(tx, p, 'opening', 'item', sku, null, { docNo, wh: w.id, qty: st.qty.toFixed(), unitCost: rate.toFixed(4) }, ip)
    docs.push({ id, docNo, wh: w.id, whName: w.name, qty: st.qty.toFixed(4), value: r.value.toFixed(2) })
  }
  return docs
}

/* ---- saving a record: called by its form, and again when an approved change is put to use (process/masters.ts) ---- */
type PartyKind = 'customer' | 'supplier'
const ITEM_TEXT = { name: 'name', hsCode: 'hsCode' } as const
async function addItem(tx: Tx, p: Principal, body: ItemInT, ip?: string) {
  // No item code given: the next free one from the company's series (ITM-00001), skipping codes entered by hand.
  let code = body.sku
  while (!code) {
    const c = await nextCode(tx, p.companyId, 'ITEM', 'ITM', 5)
    if (!(await tx.query('SELECT 1 FROM item WHERE company_id=$1 AND sku=$2', [p.companyId, c])).rowCount) code = c
  }
  const it = { ...body, sku: code }
  checkItem(it)
  settleBarcodes(it)
  checkFields(it, null, ITEM_TEXT)
  // Brand is optional for every item (owner's choice, 22 Dec; changes BRD v1.3 BR-84)
  await itemLists(tx, p.companyId, it)
  await oldCodeFree(tx, p.companyId, it.oldCode)
  await batchRules(tx, p.companyId, it)
  await checkPacksRound(tx, p.companyId, it.uom, it.units)
  await tx.query(
    `INSERT INTO item (company_id, sku, name, barcode, uom, category, item_group, kind, std_cost, sale_price, min_price, reorder_level, tax_code, hs_code, origin, old_code, batch_tracked, has_expiry)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
    [p.companyId, it.sku, it.name, it.barcode ?? null, it.uom, it.category, it.group, it.kind, it.stdCost, it.salePrice, it.minPrice, it.reorderLevel, it.taxCode, it.hsCode ?? null, it.origin ?? null, it.oldCode, it.batchTracked, it.hasExpiry])
  await itemAttrs(tx, p.companyId, it.sku, it)
  await itemDetails(tx, p.companyId, it.sku, it)
  await masterExtras(tx, p.companyId, 'item', ['sku', it.sku], 'item', it)
  await setItemLedgers(tx, p, it.sku, it.ledgers)
  if (it.catId !== undefined || it.spec) await fileItem(tx, p.companyId, it.sku, it.catId ?? null, it.spec, { isNew: true })
  else { const n = await nodeFor(tx, p.companyId, it.category, it.group); if (n) await tx.query('UPDATE item SET cat_id=$3 WHERE company_id=$1 AND sku=$2', [p.companyId, it.sku, n]) }
  for (const u of it.units)
    await tx.query('INSERT INTO item_unit (company_id, sku, uom, factor, barcode, price) VALUES ($1,$2,$3,$4,$5,$6)', [p.companyId, it.sku, u.uom, u.factor, u.barcode ?? null, u.price ?? null])
  await checkPackPrices(tx, p.companyId, it.sku)
  await writeBarcodes(tx, p.companyId, it)
  await audit(tx, p, 'create', 'item', it.sku, null, it, ip)
  const waiting = await newMaster(tx, p, 'item', it.sku, { ip })
  if (waiting && it.openingStock) throw conflict('A new item needs approval before it can hold stock. Save it without the opening stock, and enter that once it is approved.')
  const opening = it.openingStock ? await postOpening(tx, p, it.sku, it.openingStock, ip) : undefined
  return { ...(await readItem(tx, p.companyId, it.sku)), ...(opening ? { openingStock: opening } : {}), ...(waiting ? { waiting } : {}) }
}
const ItemEdit = ItemIn.omit({ sku: true }).extend({ version, active: z.boolean().default(true) })
/** The whole change of an item, with every check of its form. Also run when an approved change is put to use. */
async function saveItem(tx: Tx, p: Principal, s: string, raw: unknown, ip?: string, approved = false) {
  const it = { ...ItemEdit.parse(raw), sku: s }
  checkItem(it)
  const before = await readItem(tx, p.companyId, s)
  if (!before) throw notFound('Item')
  settleBarcodes(it, (before as { moreBarcodes?: { uom: string; barcode: string }[] }).moreBarcodes)
  checkFields(it, before, ITEM_TEXT)
  await itemLists(tx, p.companyId, it, before)
  await oldCodeFree(tx, p.companyId, it.oldCode, s)
  await batchRules(tx, p.companyId, it, before)
  // a pack already saved the wrong way round does not stop other changes; a new or changed one is refused
  const packsOf = (x: { uom: string; units?: { uom: string; factor: unknown }[] | null }) => JSON.stringify([x.uom, ...(x.units ?? []).map(u => `${u.uom} ${D(String(u.factor)).toFixed(6)}`).sort()])
  if (packsOf(before as unknown as Parameters<typeof packsOf>[0]) !== packsOf(it)) await checkPacksRound(tx, p.companyId, it.uom, it.units)
  if ((before as { kind?: string }).kind && (before as { kind: string }).kind !== it.kind) {
    const q = (await tx.query<{ qty: string }>('SELECT qty FROM item_cost WHERE company_id=$1 AND sku=$2', [p.companyId, s])).rows[0]?.qty
    if (q && D(q).gt(0)) throw conflict(`${s} has stock. It can change between a stock item, a service and a non-stock item only when it has none.`)
  }
  const r = await tx.query(
    `UPDATE item SET name=$3, barcode=$4, uom=$5, category=$6, item_group=$7, kind=$8, std_cost=$9, sale_price=$10, min_price=$11,
            reorder_level=$12, tax_code=$13, hs_code=$14, origin=$15, active=$16, old_code=$18, batch_tracked=$19, has_expiry=$20, version=version+1
      WHERE company_id=$1 AND sku=$2 AND version=$17`,
    [p.companyId, s, it.name, it.barcode ?? null, it.uom, it.category, it.group, it.kind, it.stdCost, it.salePrice, it.minPrice,
      it.reorderLevel, it.taxCode, it.hsCode ?? null, it.origin ?? null, it.active, it.version, it.oldCode, it.batchTracked, it.hasExpiry])
  if (!r.rowCount) throw conflict('Someone else saved this item after you opened it. Reload and try again.')
  await itemAttrs(tx, p.companyId, s, it)
  await itemDetails(tx, p.companyId, s, it)
  await masterExtras(tx, p.companyId, 'item', ['sku', s], 'item', it, before)
  // before any opening stock on the same save, so that goes to the account chosen
  await setItemLedgers(tx, p, s, it.ledgers, { approved })
  const was = before as { catId?: string | null; spec?: Record<string, string> | null }
  if (it.catId !== undefined || it.spec) await fileItem(tx, p.companyId, s, it.catId === undefined ? was.catId ?? null : it.catId, it.spec, { isNew: false, before: was })
  else if ((before as { category: string }).category !== it.category || (before as { group: string }).group !== it.group) {
    // a screen that still sends only the stock category and group moves the item to the matching node
    const n = await nodeFor(tx, p.companyId, it.category, it.group)
    await tx.query('UPDATE item SET cat_id=$3 WHERE company_id=$1 AND sku=$2', [p.companyId, s, n])
  }
  await tx.query('DELETE FROM item_unit WHERE company_id=$1 AND sku=$2', [p.companyId, s])
  for (const u of it.units)
    await tx.query('INSERT INTO item_unit (company_id, sku, uom, factor, barcode, price) VALUES ($1,$2,$3,$4,$5,$6)', [p.companyId, s, u.uom, u.factor, u.barcode ?? null, u.price ?? null])
  // an item whose prices were already out of step can still have anything else changed; its prices are checked once they change
  const priced = (x: { uom: string; salePrice: unknown; units?: { uom: string; factor: unknown; price?: unknown }[] | null }) => JSON.stringify([x.uom, D(String(x.salePrice ?? 0)).toFixed(4), ...(x.units ?? []).map(u => `${u.uom} ${D(String(u.factor)).toFixed(6)} ${u.price == null ? '' : D(String(u.price)).toFixed(4)}`).sort()])
  if (priced(before as unknown as Parameters<typeof priced>[0]) !== priced(it)) await checkPackPrices(tx, p.companyId, s)
  await writeBarcodes(tx, p.companyId, it)
  await familyWords(tx, p.companyId, s, before as { brand?: string | null; description?: string | null })
  await audit(tx, p, 'update', 'item', s, before, { ...it, openingStock: undefined }, ip)
  // opening stock entered on an item set up earlier: posted with the change, or neither is saved
  const opening = it.openingStock ? await postOpening(tx, p, s, it.openingStock, ip) : undefined
  return { ...(await readItem(tx, p.companyId, s)), ...(opening ? { openingStock: opening } : {}) }
}
/** Checks that need no database, the same for a new and a changed party. */
const PARTY_TEXT = { name: 'name', contact: 'person', firstName: 'person', lastName: 'person', phone: 'phone', email: 'email', iban: 'iban', swift: 'swift', bankAccountNo: 'accountNo', bankName: 'name', bankAccountName: 'name', poBox: 'poBox', postalCode: 'postalCode', idNo: 'idOrPassport' } as const
function partyChecks(kind: PartyKind, b: { phone: string; phoneCode?: string; stage?: string | null; vatTreatment: string }) {
  // round 8: no trunk 0 after the calling code ("+971 0507770072" is kept as 507770072)
  b.phone = nationalPhone(b.phone, b.phoneCode)
  if (kind === 'supplier' && b.stage) throw badRequest('Lead stage is for customers only.')
  if (kind === 'customer' && b.vatTreatment === 'overseas') throw badRequest('Overseas (reverse charge) is for suppliers. Use zero rated for an export customer.')
}
async function addParty(tx: Tx, p: Principal, kind: PartyKind, raw: unknown, ip?: string) {
  const b = vatFromStatus(kind, PartyIn.parse(raw)), id = randomUUID()
  partyChecks(kind, b)
  checkFields(b, null, PARTY_TEXT)
  await uaeTrn(tx, p.companyId, b)
  await partyLists(tx, p.companyId, b)
  await trnFree(tx, p.companyId, kind, b.trn)
  const code = b.code || await nextCode(tx, p.companyId, kind.toUpperCase(), kind === 'customer' ? 'C' : 'S')
  await tx.query(
    `INSERT INTO party (company_id, id, kind, code, name, contact, phone, email, address, city, country, trn, credit_days, credit_limit, vat_treatment, currency, stage,
                        address2, area, state, po_box, postal_code)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)`,
    [p.companyId, id, kind, code, b.name, b.contact, b.phone, b.email, b.address, b.city, b.country, b.trn ?? null, b.creditDays, b.creditLimit, b.vatTreatment, b.currency, kind === 'customer' ? (b.stage ?? 'Customer') : null,
      b.address2, b.area, b.state, b.poBox, b.postalCode])
  if (kind === 'customer') await partyAttrs(tx, p.companyId, id, b)
  if (kind === 'customer') await partyPriceList(tx, p, id, b.priceListId)
  if (kind === 'customer') await partyDiscount(tx, p, id, b.defaultDiscount)
  if (kind === 'customer') await partyFreezeDays(tx, p, id, b.freezeDays)
  await partyCurrencies(tx, p, id, b.allowedCurrencies, b.currency)
  if (kind === 'customer') await partyGroup(tx, p, id, b.customerGroupId)
  await partyBank(tx, p.companyId, id, b)
  await partyProfile(tx, p.companyId, id, b, kind)
  await masterExtras(tx, p.companyId, 'party', ['id', id], kind, b)
  await audit(tx, p, 'create', kind, id, null, { ...b, code }, ip)
  const waiting = await newMaster(tx, p, kind, id, { ip })
  return { ...maskBank(p, (await tx.query(`SELECT ${PARTY_COLS} FROM party WHERE company_id=$1 AND id=$2`, [p.companyId, id])).rows[0]), ...(waiting ? { waiting } : {}) }
}
const PartyEdit = PartyIn.omit({ code: true }).extend({ version, active: z.boolean().default(true) })
/** The whole change of a customer or supplier, with every check of its form. Also run when an approved change is put to use. */
async function saveParty(tx: Tx, p: Principal, kind: PartyKind, id: string, raw: unknown, ip?: string) {
  const b = vatFromStatus(kind, PartyEdit.parse(raw))
  partyChecks(kind, b)
  const before = (await tx.query(`SELECT ${PARTY_COLS} FROM party WHERE company_id=$1 AND kind=$2 AND id=$3`, [p.companyId, kind, id])).rows[0]
  if (!before) throw notFound(kind === 'customer' ? 'Customer' : 'Supplier')
  if (before.mergedInto && b.active) throw conflict(`${before.name} was merged into another customer, so it stays inactive.`)
  checkFields(b, before, PARTY_TEXT)
  await uaeTrn(tx, p.companyId, b, before)
  await partyLists(tx, p.companyId, b, before)
  if ((b.trn ?? null) !== (before.trn ?? null)) {
    await trnFree(tx, p.companyId, kind, b.trn, id)
    // the linked record on the other side takes the same TRN, so it is checked there too
    if (before.counterpartId) await trnFree(tx, p.companyId, kind === 'customer' ? 'supplier' : 'customer', b.trn, before.counterpartId)
  }
  const r = await tx.query(
    `UPDATE party SET name=$4, contact=$5, phone=$6, email=$7, address=$8, city=$9, country=$10, trn=$11, credit_days=$12, credit_limit=$13,
            vat_treatment=$14, currency=$15, stage=$16, active=$17, address2=$19, area=$20, state=$21, po_box=$22, postal_code=$23, version=version+1
      WHERE company_id=$1 AND kind=$2 AND id=$3 AND version=$18`,
    [p.companyId, kind, id, b.name, b.contact, b.phone, b.email, b.address, b.city, b.country, b.trn ?? null, b.creditDays, b.creditLimit,
      b.vatTreatment, b.currency, kind === 'customer' ? (b.stage ?? before.stage) : null, b.active, b.version, b.address2, b.area, b.state, b.poBox, b.postalCode])
  if (!r.rowCount) throw conflict('Someone else saved this record after you opened it. Reload and try again.')
  if (kind === 'customer') await partyAttrs(tx, p.companyId, id, b)
  if (kind === 'customer') await partyPriceList(tx, p, id, b.priceListId, before.priceListId)
  if (kind === 'customer') await partyDiscount(tx, p, id, b.defaultDiscount, before.defaultDiscount)
  if (kind === 'customer') await partyFreezeDays(tx, p, id, b.freezeDays, before.freezeDays)
  await partyCurrencies(tx, p, id, b.allowedCurrencies, b.currency, before.allowedCurrencies)
  if (kind === 'customer') await partyGroup(tx, p, id, b.customerGroupId, before.customerGroupId)
  await partyBank(tx, p.companyId, id, b)
  await partyProfile(tx, p.companyId, id, b, kind, before)
  await masterExtras(tx, p.companyId, 'party', ['id', id], kind, b, before)
  // The same company on the other side gets the same name, contacts and address.
  if (before.counterpartId)
    await tx.query(`UPDATE party c SET ${SHARED.map(f => `${f}=s.${f}`).join(', ')}, version=c.version+1
                      FROM party s WHERE s.company_id=$1 AND s.id=$2 AND c.company_id=$1 AND c.id=s.counterpart_id`, [p.companyId, id])
  await audit(tx, p, 'update', kind, id, before, b, ip)
  return maskBank(p, (await tx.query(`SELECT ${PARTY_COLS} FROM party WHERE company_id=$1 AND id=$2`, [p.companyId, id])).rows[0])
}

/** A record as the approval rules read it. */
export async function readMaster(tx: Tx, companyId: string, kind: MasterKind, key: string): Promise<Record<string, unknown> | null> {
  if (kind === 'item') return readItem(tx, companyId, key)
  return (await tx.query(`SELECT ${PARTY_COLS} FROM party WHERE company_id=$1 AND kind=$2 AND id=$3`, [companyId, kind, key])).rows[0] ?? null
}
/** Save an approved change. `only`: one field set from its own screen (the payment terms or price list of a party). */
export async function writeMaster(tx: Tx, p: Principal, kind: MasterKind, key: string, raw: Record<string, unknown>, ip?: string) {
  if (raw.only) return partyLink(tx, p, kind as PartyKind, key, raw.only as PartyLink, (raw.value as string | null) ?? null, ip)
  return kind === 'item' ? saveItem(tx, p, key, raw, ip, true) : saveParty(tx, p, kind, key, raw, ip)
}

export async function masterRoutes(app: FastifyInstance) {
  const db = app.db

  // ---- Units and VAT codes -------------------------------------------------
  app.get('/uoms', async req => {
    const p = me(req)
    return (await cq(db, p.companyId, 'SELECT code, name, decimals, uqc, active FROM uom WHERE company_id=$1 ORDER BY code', [p.companyId])).rows
  })
  app.post('/uoms', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'create')
    const b = z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,10}$/), name: z.string().trim().min(1).max(40), decimals: z.number().int().min(0).max(4).default(0),
      uqc: z.string().trim().toUpperCase().max(10).default('') }).parse(req.body)
    checkFields(b, null, { name: 'name' })
    return withCompany(db, p.companyId, async tx => {
      await tx.query('INSERT INTO uom (company_id, code, name, decimals, uqc) VALUES ($1,$2,$3,$4,$5)', [p.companyId, b.code, b.name, b.decimals, b.uqc])
      await audit(tx, p, 'create', 'uom', b.code, null, b, req.ip)
      return { code: b.code }
    })
  })
  // BRD BR-11: a unit's name and UQC (Unit Quantity Code) can be changed; its code and decimals stay, as documents use them.
  app.put('/uoms/:code', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'create')
    const code = (req.params as { code: string }).code.toUpperCase()
    const b = z.object({ name: z.string().trim().min(1).max(40).optional(), uqc: z.string().trim().toUpperCase().max(10).optional(),
      // a standard unit the screens list but this company's books never stored is added with these decimals
      decimals: z.number().int().min(0).max(4).optional() }).parse(req.body)
    if (!/^[A-Z0-9]{1,10}$/.test(code)) throw badRequest('A unit is up to 10 letters or digits.')
    return withCompany(db, p.companyId, async tx => {
      const before = (await tx.query('SELECT code, name, decimals, uqc, active FROM uom WHERE company_id=$1 AND code=$2 FOR UPDATE', [p.companyId, code])).rows[0]
      checkFields(b, before, { name: 'name' })
      if (!before) {
        if (b.decimals === undefined) throw notFound('Unit')
        await tx.query('INSERT INTO uom (company_id, code, name, decimals, uqc) VALUES ($1,$2,$3,$4,$5)', [p.companyId, code, b.name ?? code, b.decimals, b.uqc ?? ''])
        await audit(tx, p, 'create', 'uom', code, null, b, req.ip)
        return (await tx.query('SELECT code, name, decimals, uqc, active FROM uom WHERE company_id=$1 AND code=$2', [p.companyId, code])).rows[0]
      }
      await tx.query('UPDATE uom SET name=COALESCE($3,name), uqc=COALESCE($4,uqc) WHERE company_id=$1 AND code=$2', [p.companyId, code, b.name ?? null, b.uqc ?? null])
      await audit(tx, p, 'update', 'uom', code, before, b, req.ip)
      return (await tx.query('SELECT code, name, decimals, uqc, active FROM uom WHERE company_id=$1 AND code=$2', [p.companyId, code])).rows[0]
    })
  })
  app.get('/tax-codes', async req => {
    const p = me(req)
    return (await cq(db, p.companyId, 'SELECT code, name, rate, kind, active FROM tax_code WHERE company_id=$1 ORDER BY code', [p.companyId])).rows
  })

  // ---- Items ---------------------------------------------------------------
  app.get('/items', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'view')
    const q = ListQ.extend({ category: z.string().optional() }).parse(req.query)
    const r = await cq(db, p.companyId,
      `SELECT ${ITEM_COLS}, COALESCE((SELECT json_agg(json_build_object('uom', u.uom, 'factor', u.factor, 'barcode', u.barcode, 'price', u.price) ORDER BY u.factor)
                FROM item_unit u WHERE u.company_id=i.company_id AND u.sku=i.sku), '[]') AS units, count(*) OVER() AS total FROM item i
        WHERE company_id=$1 AND ${activeSql(q.active)}
          AND ($2::text IS NULL OR i.sku ILIKE '%'||$2||'%' OR i.name ILIKE '%'||$2||'%' OR EXISTS (SELECT 1 FROM item_barcode b WHERE b.company_id = i.company_id AND b.sku = i.sku AND b.barcode = $2) OR i.barcode = $2 OR i.old_code ILIKE '%'||$2||'%' OR i.part_number ILIKE '%'||$2||'%'
               OR i.brand ILIKE '%'||$2||'%' OR i.spec::text ILIKE '%'||$2||'%')
          AND ($3::text IS NULL OR i.category = $3)
        ORDER BY i.sku LIMIT $4 OFFSET $5`, [p.companyId, q.q ?? null, q.category ?? null, q.limit, q.offset])
    // standard cost only for those who may see stock cost; Sales sees prices and stock, not cost (BRD BR-33)
    const cost = seesStockCost(p)
    return { total: Number(r.rows[0]?.total ?? 0), rows: r.rows.map(({ total: _t, ...x }) => cost ? x : { ...x, stdCost: null }) }
  })

  /** An item's own ledger accounts, set on their own by whoever keeps the chart of accounts (Finance does not edit items). */
  app.put('/items/:sku/ledgers', async req => {
    const p = me(req)
    if (!maySetLedgers(p)) throw forbidden('Only the Owner and Finance choose the ledger accounts of an item.')
    const s = (req.params as { sku: string }).sku.toUpperCase()
    const b = z.object({ ledgers: LedgersIn.unwrap(), /** a family: its variants take the same change */ variants: z.boolean().default(false) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      if (!(await tx.query('SELECT 1 FROM item WHERE company_id=$1 AND sku=$2 FOR UPDATE', [p.companyId, s])).rowCount) throw notFound('Item')
      const set = async (s: string) => {
        const { version: _v, unapproved: _u, ...now } = (await readItem(tx, p.companyId, s))! as Record<string, unknown>
        return changeMaster(tx, p, 'item', s, { payload: { ...now, ledgers: b.ledgers }, ip: req.ip }, async () => {
          const c = await setItemLedgers(tx, p, s, b.ledgers)
          if (c) {
            await tx.query('UPDATE item SET version=version+1 WHERE company_id=$1 AND sku=$2', [p.companyId, s])
            await audit(tx, p, 'update', 'item', s, { ledgers: c.before }, { ledgers: c.after, ...(c.moved ? { stockMovedOn: c.moved } : {}) }, req.ip)
          }
          return c?.moved ?? null
        })
      }
      const r = await set(s)
      if (b.variants) for (const v of (await tx.query<{ sku: string }>('SELECT sku FROM item WHERE company_id=$1 AND variant_of=$2 ORDER BY sku', [p.companyId, s])).rows) await set(v.sku)
      return { ...(await readItem(tx, p.companyId, s)), stockMovedOn: r.done, ...(r.waiting ? { waiting: r.waiting } : {}) }
    })
  })

  /** The whole item list for the screens, in sku order, a page at a time by the last sku read (stream J, BR-35 and BR-69).
   *  With changedSince, only the items changed since then (migration 116), so the screens re-read what changed after a
   *  save instead of the whole catalogue. total is the company's number of items, so the screens can tell when their copy
   *  is complete. Empty values (blank text, no value, false, {} and []) are left out of each row to keep 50,000 items
   *  small; the screens read a missing value as empty. */
  app.get('/items/bulk', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'view')
    const q = z.object({ after: z.string().max(200).default(''), limit: z.coerce.number().int().min(1).max(5000).default(2000),
      changedSince: z.string().datetime({ offset: true }).optional(), bounds: z.enum(['1']).optional() }).parse(req.query)
    return withCompany(db, p.companyId, async tx => {
      const head = (await tx.query<{ total: string; asOf: Date }>('SELECT (SELECT count(*) FROM item WHERE company_id=$1) AS total, now() AS "asOf"', [p.companyId])).rows[0]!
      // bounds: the last sku of every full page from here on, so the screens can ask for the other pages all at once
      const bounds = q.bounds ? (await tx.query<{ sku: string }>(
        `SELECT sku FROM (SELECT sku, row_number() OVER (ORDER BY sku) AS n FROM item WHERE company_id=$1 AND sku > $2) x WHERE n % $3 = 0 ORDER BY sku`,
        [p.companyId, q.after, q.limit])).rows.map(x => x.sku) : undefined
      const r = await tx.query(
        `SELECT ${ITEM_COLS}, COALESCE((SELECT json_agg(json_build_object('uom', u.uom, 'factor', u.factor, 'barcode', u.barcode, 'price', u.price) ORDER BY u.factor)
                  FROM item_unit u WHERE u.company_id=i.company_id AND u.sku=i.sku), '[]') AS units FROM item i
          WHERE i.company_id=$1 AND i.sku > $2 AND ($3::timestamptz IS NULL OR i.changed_at >= $3)
          ORDER BY i.sku LIMIT $4`, [p.companyId, q.after, q.changedSince ?? null, q.limit])
      const KEEP = new Set(['sku', 'name', 'uom', 'category', 'group', 'kind', 'stdCost', 'salePrice', 'minPrice', 'reorderLevel', 'active'])
      // standard cost only for those who may see stock cost, as on /items and /items/:sku (BRD BR-33)
      const cost = seesStockCost(p)
      const rows = r.rows.map((x: Record<string, unknown>) => {
        const o: Record<string, unknown> = {}
        if (!cost) x = { ...x, stdCost: null }
        for (const [k, v] of Object.entries(x)) {
          if (!KEEP.has(k) && (v == null || v === '' || v === false || (Array.isArray(v) && !v.length) || (typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Date) && !Object.keys(v).length))) continue
          o[k] = v
        }
        return o
      })
      const last = r.rows.length === q.limit ? (r.rows[r.rows.length - 1] as { sku: string }).sku : null
      return { total: Number(head.total), asOf: head.asOf, rows, next: last, ...(bounds ? { bounds } : {}) }
    })
  })

  app.get('/items/:sku', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'view')
    const it = await withCompany(db, p.companyId, tx => readItem(tx, p.companyId, (req.params as { sku: string }).sku.toUpperCase()))
    if (!it) throw notFound('Item')
    return seesStockCost(p) ? it : { ...it, stdCost: null }
  })

  /** Scanner lookup: a barcode gives the item and the unit it was scanned in (a carton barcode gives CTN). */
  app.get('/barcodes/:code', async req => {
    const p = me(req)
    if (!can(p, 'inventory', 'view') && !can(p, 'sales', 'view') && !can(p, 'procurement', 'view')) throw forbidden()
    const r = await cq(db, p.companyId,
      `SELECT b.sku, b.uom, i.name, i.uom AS "stockUom", COALESCE(u.factor, 1) AS factor
         FROM item_barcode b JOIN item i ON i.company_id=b.company_id AND i.sku=b.sku AND i.active
         LEFT JOIN item_unit u ON u.company_id=b.company_id AND u.sku=b.sku AND u.uom=b.uom
        WHERE b.company_id=$1 AND b.barcode=$2`, [p.companyId, (req.params as { code: string }).code.trim()])
    if (!r.rows[0]) throw notFound('Barcode')
    return r.rows[0]
  })

  /** One box for a scanner or typed code: finds the item by its item code, any barcode, or the client's old code. */
  app.get('/items/lookup/:code', async req => {
    const p = me(req)
    if (!can(p, 'inventory', 'view') && !can(p, 'sales', 'view') && !can(p, 'procurement', 'view')) throw forbidden()
    const code = (req.params as { code: string }).code.trim()
    const r = await cq(db, p.companyId,
      `SELECT * FROM (
         SELECT i.sku, i.uom, i.name, i.uom AS "stockUom", 1::numeric AS factor, 'sku' AS "matchedBy", 1 AS rank FROM item i WHERE i.company_id=$1 AND i.sku=upper($2) AND i.active
         UNION ALL
         SELECT b.sku, b.uom, i.name, i.uom, COALESCE(u.factor, 1), 'barcode', 2 FROM item_barcode b JOIN item i ON i.company_id=b.company_id AND i.sku=b.sku AND i.active
           LEFT JOIN item_unit u ON u.company_id=b.company_id AND u.sku=b.sku AND u.uom=b.uom WHERE b.company_id=$1 AND b.barcode=$2
         UNION ALL
         SELECT i.sku, i.uom, i.name, i.uom, 1, 'oldCode', 3 FROM item i WHERE i.company_id=$1 AND lower(i.old_code)=lower($2) AND i.active
       ) x ORDER BY rank LIMIT 1`, [p.companyId, code])
    if (!r.rows[0]) throw notFound('Item')
    const { rank: _r, ...row } = r.rows[0]
    return row
  })

  app.post('/items', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'create')
    const body = ItemIn.parse(req.body)
    return withCompany(db, p.companyId, tx => addItem(tx, p, body, req.ip))
  })

  /** Opening stock for an existing item: one total, optionally split across stores. */
  /** Opening stock for many items at once (Inventory › Opening Stock): all posted together, or none. Lines of one item at one rate share a document per store. */
  app.post('/opening-stock', async req => {
    const p = me(req)
    const b = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), lines: z.array(z.object({
      sku: z.string().trim().toUpperCase().min(1), wh: z.string().min(1), qty: dec('Quantity', 4), cost: dec('Rate', 4),
      batch: z.string().trim().toUpperCase().max(40).optional(), mfgDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(), expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
    })).min(1, 'Add at least one line.').max(2000) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const groups = new Map<string, { sku: string; cost: string; stores: Map<string, { qty: ReturnType<typeof D>; batches: { batchNo: string; qty: ReturnType<typeof D>; mfgDate?: string | null; expiryDate?: string | null }[] }> }>()
      for (const l of b.lines) {
        if (D(l.qty).lte(0)) continue
        const k = `${l.sku}|${D(l.cost).toFixed(4)}`
        const g = groups.get(k) ?? { sku: l.sku, cost: l.cost, stores: new Map() }
        const st = g.stores.get(l.wh) ?? { qty: D(0), batches: [] }
        st.qty = st.qty.plus(l.qty)
        if (l.batch) st.batches.push({ batchNo: l.batch, qty: D(l.qty), mfgDate: l.mfgDate ?? null, expiryDate: l.expiryDate ?? null })
        g.stores.set(l.wh, st); groups.set(k, g)
      }
      if (!groups.size) throw badRequest('Enter a quantity on at least one line.')
      const docs = []
      for (const g of groups.values()) {
        const stores = [...g.stores].map(([wh, st]) => ({ wh, qty: st.qty.toFixed(4), ...(st.batches.length ? { batches: st.batches.map(x => ({ ...x, qty: x.qty.toFixed(4) })) } : {}) }))
        const total = [...g.stores.values()].reduce((t, st) => t.plus(st.qty), D(0))
        docs.push(...await postOpening(tx, p, g.sku, OpeningIn.parse({ date: b.date, qty: total.toFixed(4), unitCost: g.cost, stores }), req.ip))
      }
      return { docs }
    })
  })

  app.post('/items/:sku/opening-stock', async req => {
    const p = me(req)
    const sku = (req.params as { sku: string }).sku.toUpperCase()
    const o = OpeningIn.parse(req.body)
    return withCompany(db, p.companyId, async tx => ({ sku, stores: await postOpening(tx, p, sku, o, req.ip) }))
  })

  /** Edit an item. version must be the one read; a newer save by someone else gives 409. The SKU never changes. */
  app.put('/items/:sku', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'create')
    const s = (req.params as { sku: string }).sku.toUpperCase()
    const opening = !!ItemEdit.parse(req.body).openingStock
    return withCompany(db, p.companyId, async tx => {
      const r = await changeMaster(tx, p, 'item', s, { payload: req.body, ip: req.ip }, () => saveItem(tx, p, s, req.body, req.ip))
      if (r.waiting && opening) throw conflict('This change needs approval, so opening stock cannot be entered with it. Save one first, then the other.')
      return { ...(r.done ?? (await readItem(tx, p.companyId, s))), ...(r.waiting ? { waiting: r.waiting } : {}) }
    })
  })

  // ---- Opening balance of a customer or supplier ---------------------------
  // What they owed (or were owed) on the go-live date, as an open opening invoice or bill, so receipts and payments
  // settle it as usual. Dr Accounts Receivable / Cr Opening Balance Equity, or Dr Opening Balance Equity / Cr Accounts Payable.
  for (const kind of ['customer', 'supplier'] as const) {
    app.post(`/${kind}s/:id/opening-balance`, async req => {
      const p = me(req)
      if (!can(p, 'finance', 'post')) throw forbidden('Only Finance can post opening balances.')
      const { id } = req.params as { id: string }
      const b = z.object({ amount: dec('Opening amount', 2), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), ref: z.string().trim().max(60).default(''),
        dueDays: z.number().int().min(0).max(3650).default(30), branchId: z.string().min(1, 'Choose the branch.') }).parse(req.body)
      if (D(b.amount).lte(0)) throw badRequest('Enter the opening amount.')
      if (b.date > today()) throw badRequest('The date cannot be in the future.')
      requireBranch(p, b.branchId)
      return withCompany(db, p.companyId, async tx => {
        const party = (await tx.query<{ id: string; code: string; name: string }>('SELECT id, code, name FROM party WHERE company_id=$1 AND id=$2 AND kind=$3 FOR UPDATE', [p.companyId, id, kind])).rows[0]
        if (!party) throw notFound(kind === 'customer' ? 'Customer' : 'Supplier')
        await approvedMaster(tx, p.companyId, kind, party.id)
        const ref = b.ref || `OPENING-${party.code}`
        const taken = await openingRefTaken(tx, p.companyId, kind, party.id, ref)
        if (taken) throw conflict(openingTakenMsg(kind, party.name, ref, taken))
        const due = new Date(b.date + 'T00:00:00Z'); due.setUTCDate(due.getUTCDate() + b.dueDays)
        const dueDate = due.toISOString().slice(0, 10)
        const docId = randomUUID()
        let docNo: string
        if (kind === 'customer') {
          const wh = (await tx.query<{ id: string }>('SELECT id FROM warehouse WHERE company_id=$1 AND branch_id=$2 AND active ORDER BY id LIMIT 1', [p.companyId, b.branchId])).rows[0]?.id
          if (!wh) throw badRequest('The branch has no active warehouse.')
          docNo = await nextDocNo(tx, p.companyId, 'OBI', b.date, 'OB-INV')
          await tx.query(`INSERT INTO sales_invoice (company_id, id, doc_no, doc_date, due_date, customer_id, wh, branch_id, customer_ref, subtotal, vat, total, posted_by, opening)
                          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,0,$10,$11,true)`, [p.companyId, docId, docNo, b.date, dueDate, party.id, wh, b.branchId, ref, b.amount, p.userId])
          await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId: b.branchId, sourceType: 'sales_invoice', sourceId: docId,
            narration: `Opening invoice ${docNo} for ${party.name}, ref ${ref}`, lines: [{ purpose: 'ar', debit: D(b.amount), partyId: party.id }, { purpose: 'opening', credit: D(b.amount) }] })
        } else {
          docNo = await nextDocNo(tx, p.companyId, 'OBB', b.date, 'OB-BILL')
          await tx.query(`INSERT INTO purchase_bill (company_id, id, doc_no, doc_date, due_date, supplier_id, supplier_invoice_no, branch_id, subtotal, vat, total, notes, posted_by, opening)
                          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,0,$9,'Opening balance',$10,true)`, [p.companyId, docId, docNo, b.date, dueDate, party.id, `${ref} (opening)`, b.branchId, b.amount, p.userId])
          await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId: b.branchId, sourceType: 'purchase_bill', sourceId: docId,
            narration: `Opening bill ${docNo} from ${party.name}, ref ${ref}`, lines: [{ purpose: 'opening', debit: D(b.amount) }, { purpose: 'ap', credit: D(b.amount), partyId: party.id }] })
        }
        await audit(tx, p, 'opening_balance', 'party', party.id, null, { docNo, amount: b.amount, date: b.date, ref }, req.ip)
        return { id: docId, docNo }
      })
    })
  }

  // ---- Customers and suppliers ---------------------------------------------
  for (const kind of ['customer', 'supplier'] as const) {
    const path = `/${kind}s`

    app.get(path, async req => {
      const p = me(req)
      partyPerm(p, kind, 'view')
      const q = PartyListQ.parse(req.query)
      const r = await cq(db, p.companyId,
        `SELECT ${PARTY_COLS}, on_stop AS "onStop", ${freezeSql()} AS freeze, count(*) OVER() AS total FROM party
          WHERE company_id=$1 AND kind=$2 AND ${activeSql(q.active)}
            AND ($3::text IS NULL OR name ILIKE '%'||$3||'%' OR code ILIKE '%'||$3||'%' OR phone LIKE '%'||$3||'%' OR trn = $3)
          ORDER BY name, id LIMIT $4 OFFSET $5`, [p.companyId, kind, q.q ?? null, q.limit, q.offset])
      return { total: Number(r.rows[0]?.total ?? 0), rows: r.rows.map(({ total: _t, ...x }) => maskBank(p, x)) }
    })

    app.get(`${path}/:id`, async req => {
      const p = me(req)
      partyPerm(p, kind, 'view')
      const r = await cq(db, p.companyId, `SELECT ${PARTY_COLS}, on_stop AS "onStop", ${freezeSql()} AS freeze FROM party WHERE company_id=$1 AND kind=$2 AND id=$3`, [p.companyId, kind, (req.params as { id: string }).id])
      if (!r.rows[0]) throw notFound(kind === 'customer' ? 'Customer' : 'Supplier')
      return maskBank(p, r.rows[0])
    })

    app.post(path, async req => {
      const p = me(req)
      partyPerm(p, kind, 'create')
      return withCompany(db, p.companyId, tx => addParty(tx, p, kind, req.body, req.ip))
    })

    app.put(`${path}/:id`, async req => {
      const p = me(req)
      partyPerm(p, kind, 'create')
      const id = (req.params as { id: string }).id
      return withCompany(db, p.companyId, async tx => {
        const r = await changeMaster(tx, p, kind, id, { payload: req.body, ip: req.ip }, () => saveParty(tx, p, kind, id, req.body, req.ip))
        return { ...maskBank(p, (await tx.query(`SELECT ${PARTY_COLS} FROM party WHERE company_id=$1 AND id=$2`, [p.companyId, id])).rows[0]), ...(r.waiting ? { waiting: r.waiting } : {}) }
      })
    })

    /**
     * Mark this customer as also a supplier (or this supplier as also a customer). With no body the other
     * record is created from this one: same name, contacts, address and TRN, its own code and terms. With
     * `counterpartId` an existing record of the other kind is linked instead (for one entered twice before).
     */
    const other = kind === 'customer' ? 'supplier' : 'customer'
    app.post(`${path}/:id/link`, async req => {
      const p = me(req)
      partyPerm(p, kind, 'create'); partyPerm(p, other, 'create')
      const id = (req.params as { id: string }).id
      const b = z.object({ counterpartId: z.string().min(1).optional() }).parse(req.body ?? {})
      return withCompany(db, p.companyId, async tx => {
        const me0 = (await tx.query(`SELECT * FROM party WHERE company_id=$1 AND kind=$2 AND id=$3 FOR UPDATE`, [p.companyId, kind, id])).rows[0]
        if (!me0) throw notFound(kind === 'customer' ? 'Customer' : 'Supplier')
        if (me0.counterpart_id) throw conflict(`${me0.name} is already linked as a ${other}.`)
        let cid = b.counterpartId, made: string | null = null
        if (cid) {
          const o = (await tx.query(`SELECT name, counterpart_id FROM party WHERE company_id=$1 AND kind=$2 AND id=$3 FOR UPDATE`, [p.companyId, other, cid])).rows[0]
          if (!o) throw badRequest(`Choose an existing ${other} to link.`)
          if (o.counterpart_id) throw conflict(`${o.name} is already linked to another ${kind}.`)
        } else {
          cid = randomUUID()
          const code = await nextCode(tx, p.companyId, other.toUpperCase(), other === 'customer' ? 'C' : 'S')
          // An export customer is an overseas supplier, and the other way round; local VAT stays standard.
          const vat = me0.vat_treatment === 'standard' ? 'standard' : other === 'supplier' ? 'overseas' : 'zero'
          await tx.query(
            `INSERT INTO party (company_id, id, kind, code, ${SHARED.join(', ')}, vat_treatment, currency, stage, counterpart_id)
             SELECT company_id, $2, $3, $4, ${SHARED.join(', ')}, $5, currency, $6, id FROM party WHERE company_id=$1 AND id=$7`,
            [p.companyId, cid, other, code, vat, other === 'customer' ? 'Customer' : null, id])
          await audit(tx, p, 'create', other, cid, null, { code, from: id }, req.ip)
          made = cid
        }
        await tx.query('UPDATE party SET counterpart_id=$3, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, id, cid])
        await tx.query('UPDATE party SET counterpart_id=$3, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, cid, id])
        await audit(tx, p, 'link', kind, id, null, { counterpartId: cid }, req.ip)
        const waiting = made ? await newMaster(tx, p, other, made, { ip: req.ip }) : null
        const rows = (await tx.query(`SELECT ${PARTY_COLS} FROM party WHERE company_id=$1 AND id = ANY($2)`, [p.companyId, [id, cid]])).rows
        return { [kind]: maskBank(p, rows.find(r => r.id === id)), [other]: maskBank(p, rows.find(r => r.id === cid)), ...(waiting ? { waiting } : {}) }
      })
    })
    /** Undo the link, while nothing has been set off between the two. Both records stay. */
    app.post(`${path}/:id/unlink`, async req => {
      const p = me(req)
      partyPerm(p, kind, 'create'); partyPerm(p, other, 'create')
      const id = (req.params as { id: string }).id
      return withCompany(db, p.companyId, async tx => {
        const me0 = (await tx.query(`SELECT name, counterpart_id FROM party WHERE company_id=$1 AND kind=$2 AND id=$3 FOR UPDATE`, [p.companyId, kind, id])).rows[0]
        if (!me0) throw notFound(kind === 'customer' ? 'Customer' : 'Supplier')
        if (!me0.counterpart_id) throw conflict(`${me0.name} is not linked to a ${other}.`)
        if ((await tx.query('SELECT 1 FROM contra WHERE company_id=$1 AND ($2 IN (customer_id, supplier_id))', [p.companyId, id])).rowCount)
          throw conflict('Balances have been set off between these two, so the link stays for the record.')
        await tx.query('UPDATE party SET counterpart_id=NULL, version=version+1 WHERE company_id=$1 AND id = ANY($2)', [p.companyId, [id, me0.counterpart_id]])
        await audit(tx, p, 'unlink', kind, id, { counterpartId: me0.counterpart_id }, null, req.ip)
        return maskBank(p, (await tx.query(`SELECT ${PARTY_COLS} FROM party WHERE company_id=$1 AND id=$2`, [p.companyId, id])).rows[0])
      })
    })
  }

  // ---- Extra addresses (delivery sites) for customers and suppliers ----------
  const AddressIn = z.object({
    label: z.string().trim().min(1).max(80), address: z.string().trim().min(1).max(400), address2: z.string().trim().max(200).default(''),
    area: z.string().trim().max(80).default(''), city: z.string().trim().max(80).default(''), state: z.string().trim().max(80).default(''),
    country: z.string().trim().toUpperCase().length(2).default('AE'), poBox: z.string().trim().max(20).default(''), postalCode: z.string().trim().max(20).default(''),
    contact: z.string().trim().max(120).default(''), phone: z.string().trim().max(40).default(''), defaultDelivery: z.boolean().default(false),
  })
  const ADDRESS_TEXT = { label: 'name', contact: 'person', phone: 'phone', poBox: 'poBox', postalCode: 'postalCode' } as const
  const ADDR_COLS = `id, label, address, address2, area, city, state, country, po_box AS "poBox", postal_code AS "postalCode", contact, phone,
    is_default_delivery AS "defaultDelivery", active, version`
  for (const kind of ['customer', 'supplier'] as const) {
    const path = `/${kind}s/:id/addresses`
    const owner = async (tx: Tx, companyId: string, id: string) => {
      if (!(await tx.query('SELECT 1 FROM party WHERE company_id=$1 AND kind=$2 AND id=$3', [companyId, kind, id])).rowCount) throw notFound(kind === 'customer' ? 'Customer' : 'Supplier')
    }
    const lists = async (tx: Tx, companyId: string, a: { country: string; city: string }, before?: { country: string; city: string }) => {
      a.country = (await checkListValue(tx, companyId, 'country', a.country, before?.country)).code
      if (a.city) a.city = (await checkListValue(tx, companyId, 'city', a.city, before?.city)).code
    }
    app.get(path, async req => {
      const p = me(req)
      partyPerm(p, kind, 'view')
      const id = (req.params as { id: string }).id
      return withCompany(db, p.companyId, async tx => {
        await owner(tx, p.companyId, id)
        return (await tx.query(`SELECT ${ADDR_COLS} FROM party_address WHERE company_id=$1 AND party_id=$2 ORDER BY active DESC, is_default_delivery DESC, label`, [p.companyId, id])).rows
      })
    })
    app.post(path, async req => {
      const p = me(req)
      partyPerm(p, kind, 'create')
      const id = (req.params as { id: string }).id
      const a = AddressIn.parse(req.body)
      return withCompany(db, p.companyId, async tx => {
        await owner(tx, p.companyId, id)
        checkFields(a, null, ADDRESS_TEXT)
        await lists(tx, p.companyId, a)
        if (a.defaultDelivery) await tx.query('UPDATE party_address SET is_default_delivery=false WHERE company_id=$1 AND party_id=$2 AND is_default_delivery', [p.companyId, id])
        const aid = randomUUID()
        await tx.query(`INSERT INTO party_address (company_id, party_id, id, label, address, address2, area, city, state, country, po_box, postal_code, contact, phone, is_default_delivery)
                        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
          [p.companyId, id, aid, a.label, a.address, a.address2, a.area, a.city, a.state, a.country, a.poBox, a.postalCode, a.contact, a.phone, a.defaultDelivery])
        await audit(tx, p, 'create', `${kind}_address`, aid, null, { partyId: id, ...a }, req.ip)
        return (await tx.query(`SELECT ${ADDR_COLS} FROM party_address WHERE company_id=$1 AND id=$2`, [p.companyId, aid])).rows[0]
      })
    })
    app.put(`${path}/:addressId`, async req => {
      const p = me(req)
      partyPerm(p, kind, 'create')
      const { id, addressId } = req.params as { id: string; addressId: string }
      const a = AddressIn.extend({ active: z.boolean().default(true), version }).parse(req.body)
      return withCompany(db, p.companyId, async tx => {
        await owner(tx, p.companyId, id)
        const before = (await tx.query(`SELECT ${ADDR_COLS} FROM party_address WHERE company_id=$1 AND party_id=$2 AND id=$3`, [p.companyId, id, addressId])).rows[0]
        if (!before) throw notFound('Address')
        checkFields(a, before, ADDRESS_TEXT)
        await lists(tx, p.companyId, a, before)
        if (a.defaultDelivery && a.active) await tx.query('UPDATE party_address SET is_default_delivery=false WHERE company_id=$1 AND party_id=$2 AND id<>$3 AND is_default_delivery', [p.companyId, id, addressId])
        const r = await tx.query(`UPDATE party_address SET label=$4, address=$5, address2=$6, area=$7, city=$8, state=$9, country=$10, po_box=$11, postal_code=$12, contact=$13, phone=$14,
                                    is_default_delivery=$15, active=$16, version=version+1 WHERE company_id=$1 AND party_id=$2 AND id=$3 AND version=$17`,
          [p.companyId, id, addressId, a.label, a.address, a.address2, a.area, a.city, a.state, a.country, a.poBox, a.postalCode, a.contact, a.phone, a.defaultDelivery && a.active, a.active, a.version])
        if (!r.rowCount) throw conflict('Someone else saved this address after you opened it. Reload and try again.')
        await audit(tx, p, 'update', `${kind}_address`, addressId, before, a, req.ip)
        return (await tx.query(`SELECT ${ADDR_COLS} FROM party_address WHERE company_id=$1 AND id=$2`, [p.companyId, addressId])).rows[0]
      })
    })
  }

  // ---- Chart of accounts ---------------------------------------------------
  app.get('/accounts', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    // own: added by the company, so not one of the accounts every new company starts with (UAT review, 31 Dec)
    return (await cq<{ code: string; system: boolean }>(db, p.companyId, 'SELECT code, name, type, bank, system, purpose, active, version, group_id AS "groupId", item_use AS "itemUse" FROM account WHERE company_id=$1 ORDER BY code', [p.companyId])).rows
      .map(a => ({ ...a, own: !a.system && !STANDARD_CODES.has(a.code) }))
  })

  app.post('/accounts', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'create')
    // the code may be left out: it then comes from the group (and sub-group) the account goes under
    const b = AccountIn.extend({ code: z.union([AccountIn.shape.code, z.literal('')]).optional() }).parse(req.body)
    checkFields(b, null, { name: 'name' })
    if (b.bank && b.type !== 'Asset') throw badRequest('A bank or cash account must be an Asset.')
    return withCompany(db, p.companyId, async tx => {
      let code = b.code
      if (!code) {
        if (!b.groupId) throw badRequest('Choose the group the account goes under.')
        if (!(await groupType(tx, p.companyId, b.groupId))) throw badRequest('Choose a group.')
        code = (await nextLedgerCodeIn(tx, p.companyId, b.groupId))?.code
        if (!code) throw conflict('No free ledger code is left for this group.')
      }
      await tx.query('INSERT INTO account (company_id, code, name, type, bank) VALUES ($1,$2,$3,$4,$5)', [p.companyId, code, b.name, b.type, b.bank])
      await accountGroup(tx, p.companyId, code, b.type, b.groupId)
      await audit(tx, p, 'create', 'account', code, null, { ...b, code }, req.ip)
      return { code }
    })
  })

  /** Rename, retype (it takes the nature of the group it moves to) or deactivate. System accounts (used by automatic postings) stay active. */
  app.put('/accounts/:code', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'create')
    const code = (req.params as { code: string }).code
    const b = AccountIn.omit({ code: true }).extend({ version, active: z.boolean().default(true) }).parse(req.body)
    if (b.bank && b.type !== 'Asset') throw badRequest('A bank or cash account must be an Asset.')
    return withCompany(db, p.companyId, async tx => {
      const before = (await tx.query('SELECT code, name, type, bank, system, purpose, active, version, group_id AS "groupId", item_use AS "itemUse" FROM account WHERE company_id=$1 AND code=$2', [p.companyId, code])).rows[0]
      if (!before) throw notFound('Account')
      checkFields(b, before, { name: 'name' })
      // an item posts to it: it stays open and of its kind (whoever would change it is told which items)
      if (b.type !== before.type || !b.active || b.bank !== before.bank) {
        const used = await itemsOnAccount(tx, p.companyId, code)
        if (used) throw conflict(`${code} ${before.name} is the ledger of ${used}. Choose another account on the item first.`)
        if (before.itemUse.length && (b.type !== before.type || b.bank !== before.bank)) throw conflict(`${code} ${before.name} holds entries of items, so its type stays as it is.`)
      }
      if (before.system && (!b.active || b.bank !== before.bank))
        throw conflict('This account is used by automatic postings. You can rename it or move it to another group, but not deactivate it.')
      // a new nature comes with the group it moves to, never on its own for a system account
      if (before.system && b.type !== before.type && !b.groupId) throw conflict('This account is used by automatic postings. To change its type, move it to a group of that type.')
      await checkNatureChange(tx, p.companyId, before, b.type)
      const r = await tx.query('UPDATE account SET name=$3, type=$4, bank=$5, active=$6, version=version+1 WHERE company_id=$1 AND code=$2 AND version=$7',
        [p.companyId, code, b.name, b.type, b.bank, b.active, b.version])
      if (!r.rowCount) throw conflict('Someone else saved this account after you opened it. Reload and try again.')
      await accountGroup(tx, p.companyId, code, b.type, b.groupId)
      await audit(tx, p, 'update', 'account', code, before, b, req.ip)
      return { ok: true }
    })
  })
}
