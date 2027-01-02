/* Bulk import (data migration): bring items, opening stock, customers, suppliers, employees, ledger accounts and opening
   ledger balances in from Excel or CSV when a company moves from another system or from spreadsheets.
   Reading the sheet, matching its columns, checking every row and posting the good ones all happen here, with no browser
   needed, so the same steps run in the tests. A Tally export is turned into the same rows in tally.ts. */
import { BARCODE, barcodesOf, codesIn, unitBarcodes, withCodes } from './barcodes'
import type { Data, Employee, EmpStatus, Item, ItemUnit, ModuleId, Party, PermAction } from './types'
import { textProblem } from './fieldRules'
import { addItem, addParty, fail, nextNo, updateItem, updateParty } from './engine'
import { postOpeningStock, type OpeningLine } from './trade'
import { postOpeningBalances } from './tax'
import { addAccountUnder, allGroups, updateAccount } from './coa'
import { audit } from './approvals'
import { ACC } from './accounting'
import { CURRENCIES } from './currency'
import { addUnit, setUnitUqc, simpleUnits, packInverted, resolveFactor, packPriceProblem, saveItemUnits } from './units'
import { addDays, round2, round4, today, uid, currencyCode } from './util'
import { catNode, chainOf, effectiveAttrs, specValue } from './catalogue'
import { ATTR_SLOTS, attrCells, attrsIn, catalogueGaps, demoFamilies, fileIn, KIND_LABEL, kindIn, planFamilies, specIn, taxIn, taxName, type FamilyHere, type FamilyPlan, type TaxName } from './itemImport'

export type ImportKind = 'items' | 'opening-stock' | 'customers' | 'suppliers' | 'employees' | 'accounts' | 'ledger-balances' | 'units'
export interface ImportCol { key: string; label: string; required?: boolean; hint: string; example: string; aliases?: string[] }
export interface ImportDef {
  id: ImportKind; label: string; blurb: string; perm: [ModuleId, PermAction]
  /** Rows match a record already in the system by this (shown to the user). */
  matchBy?: string
  /** Posts figures (opening stock or balances) and so needs the go-live date. */
  posts: boolean
  cols: ImportCol[]
}

const C = (key: string, label: string, hint: string, example: string, more: { required?: boolean; aliases?: string[] } = {}): ImportCol => ({ key, label, hint, example, ...more })
const R = { required: true }

/** BRD BR-10: E-Invoice / Tax Fields on the customers import and export (TRN has its own column). */
const TAX_COLS: ImportCol[] = [
  C('tin', 'TIN', '', '00123'), C('peppolId', 'Peppol ID', '', '0235:100123456700003'),
  C('partyZone', 'Type of party', 'Designated Zone or Not Applicable.', 'Not Applicable', { aliases: ['party type', 'zone'] }),
  C('freeZoneNo', 'Free Zone Number', 'Needed for a Designated Zone party.', '', { aliases: ['free zone no'] }),
  C('dlnIssuer', 'Digital Location Number Issuer', '', ''), C('dln', 'Digital Location Number', '', ''),
  C('dinIssuer', 'Digital Identity Number Issuer', '', ''), C('din', 'Digital Identity Number', '', ''),
  C('agencyId', 'Agency ID', '', ''), C('legalAgencyId', 'Legal Agency Identifier', '', ''),
  C('tradeLicenceNo', 'Trade License Number', '', '', { aliases: ['trade licence number', 'trade license no', 'licence no'] }), C('agencyName', 'Agency Name', '', ''),
  // BRD v1.3 BR-80 and BR-81: CT registration number and trade licence expiry, added at the end so older files still match
  C('ctNo', 'CT Registration Number', 'Corporate Tax registration number, at most 15 characters.', '', { aliases: ['ct number', 'ct no', 'corporate tax number', 'ct trn'] }),
  C('tradeLicenceExpiry', 'Trade Licence Expiry', 'Date, as YYYY-MM-DD.', '', { aliases: ['trade license expiry', 'licence expiry', 'license expiry'] }),
]
const ZONE: Record<string, Party['partyZone']> = { 'designated zone': 'designated_zone', designated_zone: 'designated_zone', 'not applicable': 'not_applicable', not_applicable: 'not_applicable' }
const ZONE_LABEL: Record<string, string> = { designated_zone: 'Designated Zone', not_applicable: 'Not Applicable' }

export const IMPORT_DEFS: ImportDef[] = [
  { id: 'items', label: 'Items', blurb: 'Products and services with unit, category, cost and price. Add an opening quantity to bring in stock in the same go.', perm: ['inventory', 'create'], matchBy: 'SKU', posts: true, cols: [
    C('sku', 'SKU', 'Your item code. Existing SKUs are updated.', 'LED-50', { ...R, aliases: ['item code', 'code', 'product code', 'part no', 'part number', 'stock code'] }),
    C('name', 'Item name', 'Required for a new item.', 'LED Panel 50W', { ...R, aliases: ['name', 'description', 'item', 'product', 'product name', 'item description'] }),
    C('barcode', 'Barcode', 'Must not repeat. More than one for the same unit: separate them with commas.', '6291000000501', { aliases: ['ean', 'upc'] }),
    C('uom', 'Unit', 'Stock unit, such as PCS, BOX or KG. A unit not yet in Units of Measure is added.', 'PCS', { aliases: ['stock unit', 'uom', 'base unit', 'units'] }),
    C('category', 'Category', 'Optional. Blank: none (General on the demo edition).', 'Lighting', { aliases: ['stock category', 'item category'] }),
    C('group', 'Stock group', 'Blank: the category.', 'Indoor Lighting', { aliases: ['group', 'item group', 'sub category'] }),
    C('cost', 'Standard cost', 'Cost of one, in AED.', '42.50', { aliases: ['cost', 'cost price', 'purchase price', 'standard cost aed', 'buying price'] }),
    C('price', 'List price', 'Selling price of one, in AED.', '65', { aliases: ['price', 'selling price', 'sale price', 'sales price', 'rate', 'mrp'] }),
    C('reorderLevel', 'Reorder level', 'Blank: 0.', '20', { aliases: ['reorder', 'min stock', 'minimum stock', 'reorder qty'] }),
    C('minPrice', 'Bottom price', 'Lowest price it may be sold at.', '55', { aliases: ['minimum price', 'floor price', 'min price'] }),
    C('brand', 'Brand', 'Optional. Blank: the item shows as No brand in reports.', 'Philips'),
    C('hsCode', 'HS code', 'Customs tariff code.', '9405.11.00', { aliases: ['hs', 'hsn', 'hsn code', 'tariff code'] }),
    C('origin', 'Country of origin', 'Two-letter code such as CN or AE.', 'CN', { aliases: ['origin', 'country'] }),
    C('batchTracked', 'Track batch', 'Yes or No.', 'No', { aliases: ['batch tracked', 'batch', 'batch wise', 'lot tracked'] }),
    C('shelfLifeDays', 'Shelf life (days)', 'Batch-tracked items only.', '', { aliases: ['shelf life'] }),
    C('serialTracked', 'Track serial', 'Yes or No.', 'No', { aliases: ['serial tracked', 'serial'] }),
    C('openingQty', 'Opening qty', 'Stock on hand at go-live. Blank: none.', '120', { aliases: ['opening stock', 'opening quantity', 'qty on hand', 'on hand', 'stock', 'quantity', 'qty'] }),
    C('openingLocation', 'Opening location', 'Warehouse code or name. Blank: the default location.', 'DXB-MAIN', { aliases: ['location', 'warehouse', 'godown', 'store'] }),
    C('openingRate', 'Opening rate', 'Cost of one for the opening stock. Blank: the standard cost.', '42.50', { aliases: ['opening cost', 'valuation rate', 'opening value rate'] }),
    // 27 Dec: bigger packs with their own barcodes, added at the end so older files still match
    ...([[1, 'BOX', '12', '6291000000518', '740', ['box']], [2, 'CTN', '144', '6291000000525', '8600', ['carton', 'ctn']]] as const).flatMap(([n, unit, holds, code, price, names]) => [
      C(`pack${n}Unit`, `Pack ${n} unit`, 'A bigger pack it is bought, sold or counted in, such as BOX or CTN.', unit),
      C(`pack${n}Holds`, `Pack ${n} holds`, 'How many stock units one pack holds.', holds, { aliases: names.map(x => `${x} qty`) }),
      C(`pack${n}Barcode`, `Pack ${n} barcode`, 'The barcode on the pack. Must not repeat. More than one: separate them with commas.', code, { aliases: names.map(x => `${x} barcode`) }),
      C(`pack${n}Price`, `Pack ${n} price`, 'Selling price of one pack, in AED. Blank: the list price times what it holds.', price, { aliases: names.map(x => `${x} price`) }),
    ]),
    // 2 Jan: every other column of the single-sheet item template, after the older ones for the same reason
    C('pack3Unit', 'Pack 3 unit', 'A third, bigger pack, such as PLT.', 'PLT'),
    C('pack3Holds', 'Pack 3 holds', 'How many stock units one pack holds.', '2880', { aliases: ['pallet qty'] }),
    C('pack3Barcode', 'Pack 3 barcode', 'The barcode on the pack. Must not repeat.', '', { aliases: ['pallet barcode'] }),
    C('pack3Price', 'Pack 3 price', 'Selling price of one pack, in AED. Blank: the list price times what it holds.', '', { aliases: ['pallet price'] }),
    C('kind', 'Item type', 'Stock item, Service or Non-stock item. Blank: Stock item.', 'Stock item'),
    C('sub2', 'Sub category 2', 'A level below the sub category (stock group).', 'Panel lights', { aliases: ['sub category level 2', 'sub sub category'] }),
    C('buyUom', 'Buying unit', 'The unit it is usually bought in: the stock unit or one of its packs.', 'CTN', { aliases: ['purchase unit', 'buy unit'] }),
    C('sellUom', 'Selling unit', 'The unit it is usually sold in: the stock unit or one of its packs.', 'BOX', { aliases: ['sales unit', 'sell unit'] }),
    ...ATTR_SLOTS.flatMap(n => { const [name, value] = ([['Colour', 'White'], ['Wattage (W)', '50'], ['Size', '60x60'], ['Material', 'Aluminium']] as const)[n - 1]!; return [
      C(`attr${n}Name`, `Attribute ${n} name`, n === 1 ? 'What the item differs by, such as Colour or Size. A unit goes in brackets: Tip size (mm).' : 'Another attribute.', name),
      C(`attr${n}Value`, `Attribute ${n} value`, 'The value this item has.', value),
    ] }),
    C('family', 'Product family', 'The same name on every item that is one product in different colours or sizes.', 'LED Panel', { aliases: ['family', 'variant of', 'item family'] }),
    C('vat', 'VAT', 'VAT 5%, VAT 0% or Exempt. Blank: VAT 5%.', 'VAT 5%', { aliases: ['vat rate', 'tax code', 'vat code'] }),
    C('partNumber', 'Maker’s part no.', 'The maker’s or supplier’s own number.', 'PHL-50W-WH', { aliases: ['makers part no', 'maker part no', 'manufacturer part no', 'mpn'] }),
    C('oldCode', 'Old system code', 'The code it had before. Search still finds it.', 'OLD-1042', { aliases: ['old code', 'old item code', 'previous code'] }),
    C('bin', 'Shelf / bin', 'Where it is kept, such as A-02-1.', 'A-02-1', { aliases: ['bin', 'shelf', 'rack', 'bin location'] }),
    C('hasExpiry', 'Has expiry date', 'Yes or No. Batch-tracked items only.', 'No', { aliases: ['expiry tracked', 'expiry dated'] }),
    C('description', 'Long description', 'Printed under the name on documents.', '', { aliases: ['full description', 'detailed description', 'specification'] }),
  ] },
  { id: 'opening-stock', label: 'Opening stock', blurb: 'Quantity and cost of each item by location, with batch and expiry where tracked. Posted as one opening stock entry.', perm: ['inventory', 'post'], posts: true, cols: [
    C('sku', 'SKU', 'Item code or barcode of an item already set up.', 'LED-12', { ...R, aliases: ['item code', 'code', 'item', 'barcode', 'part no'] }),
    C('location', 'Location', 'Warehouse code or name. Blank: the default location.', 'DXB-MAIN', { aliases: ['warehouse', 'godown', 'store', 'branch'] }),
    C('qty', 'Quantity', 'In the item’s stock unit.', '40', { ...R, aliases: ['qty', 'opening qty', 'on hand', 'stock', 'closing qty', 'closing stock'] }),
    C('rate', 'Rate', 'Cost of one, in AED. Or give the value instead.', '12.50', { aliases: ['cost', 'unit cost', 'valuation rate', 'rate aed', 'avg cost', 'average cost'] }),
    C('value', 'Value', 'Total cost of the line, in AED, if you have no rate.', '', { aliases: ['amount', 'total value', 'stock value', 'closing value'] }),
    C('batch', 'Batch', 'Required for batch-tracked items.', '', { aliases: ['batch no', 'lot', 'lot no', 'batch number'] }),
    C('expiry', 'Expiry', 'Date the batch expires.', '', { aliases: ['expiry date', 'exp', 'best before'] }),
  ] },
  ...(['customers', 'suppliers'] as const).map((k): ImportDef => {
    const cust = k === 'customers'
    return { id: k, label: cust ? 'Customers' : 'Suppliers', blurb: cust ? 'Who you sell to, with credit terms and what each one owed you at go-live. Several rows for one customer bring in several open invoices.' : 'Who you buy from, with terms and what you owed each one at go-live. Several rows for one supplier bring in several open bills.', perm: ['crm', 'create'], matchBy: 'code, then name', posts: true, cols: [
      C('code', cust ? 'Customer code' : 'Supplier code', 'Used to find one already here. New ones get the next code.', cust ? 'C014' : 'S009', { aliases: ['code', 'account code', 'party code', 'ledger code'] }),
      C('name', 'Name', 'Company or person.', cust ? 'Gulf Lights Trading LLC' : 'Ningbo Lighting Co.', { ...R, aliases: ['company', 'company name', 'customer name', 'supplier name', 'party', 'party name', 'ledger name', 'account name'] }),
      C('contact', 'Contact person', '', 'Omar Saleh', { aliases: ['contact', 'contact name'] }),
      C('phone', 'Phone', '', '+971 4 555 0101', { aliases: ['mobile', 'tel', 'telephone'] }),
      C('email', 'Email', '', 'accounts@example.ae', { aliases: ['e mail', 'mail'] }),
      C('city', 'City', 'City or emirate.', 'Dubai', { aliases: ['emirate', 'state', 'location', 'address'] }),
      C('trn', 'TRN', 'VAT number: 15 digits, starting with 1.', '100123456700003', { aliases: ['vat no', 'vat number', 'tax number', 'trn no', 'tin'] }),
      C('creditDays', 'Credit days', 'Blank: 30.', '30', { aliases: ['credit period', 'terms', 'payment terms', 'credit terms'] }),
      ...(cust ? [C('creditLimit', 'Credit limit', 'AED; blank or 0: no limit.', '50000', { aliases: ['limit'] }), C('category', 'Business type', 'What kind of business they are: Contractor, Hospitality, Retail & malls…', 'Contractor', { aliases: ['category', 'segment', 'customer category', 'business', 'industry'] })] : []),
      C('currency', 'Currency', 'Billing currency. Blank: AED.', 'AED', { aliases: ['ccy'] }),
      C('openingBalance', 'Opening balance', cust ? 'What they owed you at go-live (AED).' : 'What you owed them at go-live (AED).', '12500', { aliases: ['opening', 'balance', 'outstanding', 'amount due', 'opening amount', 'closing balance'] }),
      C('openingRef', 'Invoice no.', cust ? 'Old invoice number. Blank: OB-code.' : 'Supplier’s bill number. Blank: OB-code.', cust ? 'INV-2291' : 'NB-7781', { aliases: ['reference', 'ref', 'bill no', 'invoice number', 'document no', 'opening ref'] }),
      C('openingDate', 'Invoice date', 'Blank: the go-live date.', '2026-11-15', { aliases: ['bill date', 'document date', 'date'] }),
      C('dueDate', 'Due date', 'Blank: date plus credit days.', '2026-12-15', { aliases: ['due', 'due on'] }),
      // BRD BR-10: the customer's E-Invoice / Tax Fields, kept as text so leading zeros stay (TRN is above)
      ...(cust ? TAX_COLS : []),
    ] }
  }),
  { id: 'employees', label: 'Employees', blurb: 'Staff with department, pay, visa, Emirates ID and bank details for WPS.', perm: ['hr', 'create'], matchBy: 'employee no., then name', posts: false, cols: [
    C('no', 'Employee no.', 'Blank: the next number.', 'EMP-120', { aliases: ['emp no', 'employee id', 'staff no', 'id', 'employee code'] }),
    C('name', 'Name', 'As on the passport.', 'Ravi Menon', { ...R, aliases: ['employee name', 'full name', 'staff name'] }),
    C('nationality', 'Nationality', '', 'Indian'),
    C('department', 'Department', 'Required for a new employee.', 'Warehouse', { ...R, aliases: ['dept'] }),
    C('designation', 'Job title', 'Required for a new employee.', 'Storekeeper', { ...R, aliases: ['designation', 'position', 'title', 'job'] }),
    C('branch', 'Branch', 'Branch code or name. Blank: the first branch.', 'DXB', { aliases: ['branch code', 'location', 'site'] }),
    C('joinDate', 'Joining date', 'Required for a new employee.', '2023-04-01', { ...R, aliases: ['join date', 'doj', 'date of joining', 'joined'] }),
    C('email', 'Email', '', 'ravi@example.ae'),
    C('phone', 'Phone', '', '+971 50 555 0102', { aliases: ['mobile'] }),
    C('basic', 'Basic salary', 'Monthly, AED. Required for a new employee.', '2500', { ...R, aliases: ['basic', 'basic pay'] }),
    C('housing', 'Housing allowance', 'Monthly, AED.', '1000', { aliases: ['housing', 'hra'] }),
    C('transport', 'Transport allowance', 'Monthly, AED.', '300', { aliases: ['transport', 'travel allowance'] }),
    C('other', 'Other allowance', 'Monthly, AED.', '0', { aliases: ['other', 'other allowances'] }),
    C('eidNo', 'Emirates ID no.', '784-YYYY-NNNNNNN-N', '784-1990-1234567-1', { aliases: ['emirates id', 'eid', 'eid no'] }),
    C('eidExpiry', 'Emirates ID expiry', '', '2027-03-31', { aliases: ['eid expiry'] }),
    C('visaExpiry', 'Visa expiry', '', '2027-03-31', { aliases: ['residence expiry', 'visa expiry date'] }),
    C('passportExpiry', 'Passport expiry', '', '2030-06-30', { aliases: ['passport expiry date'] }),
    C('laborCardNo', 'Labour card no.', '', '12345678', { aliases: ['labor card no', 'labour card', 'labor card', 'work permit', 'mohre no'] }),
    C('bank', 'Bank', '', 'Emirates NBD', { aliases: ['bank name'] }),
    C('iban', 'IBAN', 'UAE IBANs start AE and have 23 characters.', 'AE070331234567890123456', { aliases: ['account no', 'iban no'] }),
    C('routingCode', 'Routing code', 'WPS routing (agent) code.', '302620122', { aliases: ['routing', 'wps routing code', 'agent code'] }),
    C('leaveBalance', 'Leave balance', 'Annual leave days owed at go-live.', '12', { aliases: ['leave', 'leave days'] }),
    C('status', 'Status', 'Active, On leave or Left. Blank: Active.', 'Active'),
  ] },
  { id: 'accounts', label: 'Chart of accounts', blurb: 'Ledger accounts and the group each one sits under, such as Bank Accounts or Indirect Expenses.', perm: ['finance', 'create'], matchBy: 'code, then name', posts: false, cols: [
    C('code', 'Code', 'Blank: the next free code for its type.', '6320', { aliases: ['account code', 'ledger code', 'gl code'] }),
    C('name', 'Account name', '', 'Generator Rental', { ...R, aliases: ['name', 'ledger', 'ledger name', 'account'] }),
    C('group', 'Group', 'The group it goes under, as in Chart of Accounts.', 'Indirect Expenses', { ...R, aliases: ['under', 'parent', 'account group', 'group name'] }),
  ] },
  // BRD BR-11: units with their UQC; a unit already here keeps its code and conversions, only its description and UQC change
  { id: 'units', label: 'Units (UOM)', blurb: 'Units of measure with their UQC (Unit Quantity Code) for e-invoices. Units already here get the description and UQC from the file.', perm: ['inventory', 'create'], matchBy: 'unit code', posts: false, cols: [
    C('code', 'Unit', 'As printed on documents: up to 10 letters or digits.', 'BOX', { ...R, aliases: ['uom', 'unit code', 'code', 'symbol'] }),
    C('name', 'Description', '', 'Box', { aliases: ['unit name', 'name'] }),
    C('whole', 'Whole units only', 'Yes or No. Blank: Yes. Only for a new unit.', 'Yes', { aliases: ['whole', 'integer'] }),
    C('uqc', 'UQC', 'Unit Quantity Code, as your e-invoicing provider gives it.', 'BOX', { aliases: ['unit quantity code', 'uqc code'] }),
  ] },
  { id: 'ledger-balances', label: 'Opening ledger balances', blurb: 'Bank, cash, assets, loans and capital at go-live (a trial balance). Customer and supplier balances go in their own imports, stock through opening stock.', perm: ['finance', 'post'], posts: true, cols: [
    C('account', 'Account', 'Code or name of a ledger account.', '1110', { ...R, aliases: ['code', 'account code', 'ledger', 'ledger name', 'account name', 'name', 'particulars'] }),
    C('debit', 'Debit', 'AED. Assets and expenses.', '85000', { aliases: ['dr', 'debit balance', 'debit amount'] }),
    C('credit', 'Credit', 'AED. Liabilities, capital and income.', '', { aliases: ['cr', 'credit balance', 'credit amount'] }),
  ] },
]
export const importDef = (k: ImportKind) => IMPORT_DEFS.find(x => x.id === k)!

/* ---------------- reading a sheet ---------------- */
/** CSV, semicolon-separated or tab-separated text (rows copied from Excel paste as tabs). */
export function parseDelimited(text: string): string[][] {
  const src = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  const first = src.split('\n').find(l => l.trim()) ?? ''
  const count = (ch: string) => first.split(ch).length - 1
  const sep = count('\t') > 0 ? '\t' : count(';') > count(',') ? ';' : ','
  const rows: string[][] = []
  let row: string[] = [], cell = '', q = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (q) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++ }
      else if (ch === '"') q = false
      else cell += ch
    } else if (ch === '"' && cell.trim() === '') { q = true; cell = '' }
    else if (ch === sep) { row.push(cell); cell = '' }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = '' }
    else cell += ch
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row) }
  return rows.map(r => r.map(c => c.trim()))
}

export const normHead = (s: string) => s.toLowerCase().replace(/\*/g, '').replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim()
const blank = (r: string[]) => r.every(c => !String(c ?? '').trim())

export interface ColumnMap { headerRow: number; map: Record<string, number>; unknown: string[]; missing: string[] }
/** Find the header row (title lines above it are skipped) and which column holds each field. */
export function mapColumns(def: ImportDef, rows: string[][]): ColumnMap {
  const names = def.cols.map(c => ({ key: c.key, all: new Set([c.label, c.key, ...(c.aliases ?? [])].map(normHead)) }))
  let best: ColumnMap = { headerRow: -1, map: {}, unknown: [], missing: def.cols.filter(c => c.required).map(c => c.label) }, bestN = 0
  for (let r = 0; r < Math.min(rows.length, 20); r++) {
    const map: Record<string, number> = {}, unknown: string[] = []
    rows[r].forEach((h, i) => {
      const n = normHead(String(h ?? '')); if (!n) return
      // an exact label wins over an alias, so "Opening qty" is not taken for "Quantity"
      const hit = names.find(x => !(x.key in map) && normHead(def.cols.find(c => c.key === x.key)!.label) === n) ?? names.find(x => !(x.key in map) && x.all.has(n))
      if (hit) map[hit.key] = i; else unknown.push(String(h).trim())
    })
    const n = Object.keys(map).length
    if (n > bestN) { bestN = n; best = { headerRow: r, map, unknown, missing: def.cols.filter(c => c.required && !(c.key in map) && !(def.id === 'employees' && c.key !== 'name') && !(def.id === 'items' && c.key === 'name')).map(c => c.label) } }
  }
  return best
}

export interface ImportRecord { line: number; values: Record<string, string> }
/** The rows under the header as field → text, with blank rows dropped. `line` is the row number in the sheet. */
export function toRecords(rows: string[][], cm: ColumnMap): ImportRecord[] {
  if (cm.headerRow < 0) return []
  return rows.slice(cm.headerRow + 1).map((r, i) => ({ line: cm.headerRow + i + 2, r })).filter(x => !blank(x.r))
    .map(x => ({ line: x.line, values: Object.fromEntries(Object.entries(cm.map).map(([k, i]) => [k, String(x.r[i] ?? '').trim()])) }))
}

/* ---------------- reading values ---------------- */
export function parseNum(s: string | undefined): number | undefined | null {
  if (s == null) return undefined
  let t = String(s).trim()
  if (!t || t === '-') return undefined
  let neg = false
  if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1) }
  t = t.replace(/\b(aed|dhs|dh)\b/gi, '').replace(/[\s,]/g, '')
  if (/(dr|cr)$/i.test(t)) { if (/cr$/i.test(t)) neg = !neg; t = t.slice(0, -2) }
  const n = Number(t)
  return Number.isFinite(n) ? (neg ? -n : n) : null
}
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
/** 2026-03-31, 31/03/2026, 31-03-26, 31-Mar-2026, 20260331 (Tally) or an Excel serial number. Day comes before month. */
export function parseDate(s: string | undefined): string | undefined | null {
  const t = String(s ?? '').trim()
  if (!t) return undefined
  const ok = (y: number, m: number, d: number) => { if (y < 100) y += 2000; const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; const dt = new Date(iso + 'T00:00:00Z'); return m >= 1 && m <= 12 && !Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === iso ? iso : null }
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) return ok(+m[1], +m[2], +m[3])
  m = t.match(/^(\d{4})(\d{2})(\d{2})$/); if (m) return ok(+m[1], +m[2], +m[3])
  m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/); if (m) return ok(+m[3], +m[2], +m[1])
  m = t.match(/^(\d{1,2})[\s/-]([A-Za-z]{3})[A-Za-z]*[\s/-](\d{2,4})$/); if (m && MON.includes(m[2].toLowerCase())) return ok(+m[3], MON.indexOf(m[2].toLowerCase()) + 1, +m[1])
  if (/^\d{5}(\.\d+)?$/.test(t)) return new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(t)) * 86400000).toISOString().slice(0, 10)
  return null
}
const yes = (s?: string) => /^(y|yes|true|1|on)$/i.test(String(s ?? '').trim())
const no = (s?: string) => /^(n|no|false|0|off)$/i.test(String(s ?? '').trim())

/* ---------------- checking rows ---------------- */
export type RowStatus = 'new' | 'update' | 'skip' | 'error'
export interface CheckedRow { line: number; values: Record<string, string>; status: RowStatus; label: string; errors: string[]; notes: string[] }
export interface ImportOptions {
  /** upsert: add new records and update ones already here; new-only: leave existing records as they are. */
  mode: 'upsert' | 'new-only'
  /** Go-live date for opening stock and balances. */
  date: string
  /** Default location for opening stock with no location given. */
  wh: string
  /** BRD v1.3 BR-84 (server build, the item catalogue): Category is optional: a blank one stays blank instead of becoming
   *  General. Brand is optional too (owner's choice, 22 Dec). */
  catalogue?: boolean
  /** The company's tax codes, for the VAT column (server build; left out: the usual ones). */
  taxCodes?: TaxName[] | null
  /** The product families the file names that are already here, and every family's code (server build: read when the file is loaded). */
  families?: FamilyHere[]; familySkus?: string[]
}
/** The go-live date suggested: the one already used for opening balances or stock, unless the books are closed through it. */
export const defaultOptions = (d: Data): ImportOptions => {
  const used = d.openingBatches?.[0]?.date ?? d.openings[0]?.date
  return { mode: 'upsert', date: used && !(d.company.lockDate && used <= d.company.lockDate) ? used : today(), wh: d.warehouses[0]?.id ?? '' }
}
/** Why figures cannot be posted on this date, if they cannot. */
export const dateProblem = (d: Data, date: string) => !date ? 'Choose the go-live date.' : d.company.lockDate && date <= d.company.lockDate ? `The books are closed through ${d.company.lockDate}: choose a go-live date after that, or ask Finance to reopen the period.` : ''

const lc = (s: string) => s.trim().toLowerCase()
const findWh = (d: Data, s: string) => { const k = lc(s); return k ? d.warehouses.find(w => lc(w.id) === k || lc(w.code) === k || lc(w.name) === k || lc(w.id) === `wh-${k}`) : undefined }
const findBranch = (d: Data, s: string) => { const k = lc(s); return k ? d.branches.find(b => lc(b.id) === k || lc(b.code) === k || lc(b.name) === k || lc(b.city) === k) : undefined }
const findAccount = (d: Data, s: string) => { const k = lc(s); return k ? d.accounts.find(a => lc(a.code) === k) ?? d.accounts.find(a => lc(a.name) === k) : undefined }
const findGroup = (d: Data, s: string) => { const k = lc(s); return k ? allGroups(d).find(g => lc(g.name) === k || lc(g.id) === k) : undefined }
const findParty = (d: Data, kind: 'customers' | 'suppliers', code: string, name: string) => (code ? d[kind].find(p => lc(p.code) === lc(code)) : undefined) ?? (name ? d[kind].find(p => lc(p.name) === lc(name)) : undefined)
const findEmp = (d: Data, no: string, name: string) => (no ? d.employees.find(e => lc(e.no) === lc(no)) : undefined) ?? (name ? d.employees.find(e => lc(e.name) === lc(name)) : undefined)
const UNIT_ALIAS: Record<string, string> = { NOS: 'PCS', NO: 'PCS', PC: 'PCS', PCS: 'PCS', PIECE: 'PCS', PIECES: 'PCS', EA: 'PCS', EACH: 'PCS', UNIT: 'PCS', UNITS: 'PCS', KGS: 'KG', KILO: 'KG', MTRS: 'MTR', M: 'MTR', METER: 'MTR', METRE: 'MTR', MTS: 'MTR', LTRS: 'LTR', L: 'LTR', LITRE: 'LTR', BOXES: 'BOX', CTNS: 'CTN', CARTON: 'CTN', DOZ: 'DZN', DOZEN: 'DZN', SETS: 'SET', PKTS: 'PKT', PACKET: 'PKT', ROLLS: 'ROLL', PLTS: 'PLT', PALLET: 'PLT' }
/** A unit as written in an old system (Nos, Kgs, Mtrs) to a unit code here. */
export function unitCode(d: Data, s: string) {
  const u = s.trim().toUpperCase().replace(/[^A-Z0-9.]/g, '')
  if (!u) return ''
  if (simpleUnits(d).some(x => x.code === u)) return u
  return UNIT_ALIAS[u] ?? u
}
/** The next free ledger code for an account type: 6xxx for expenses, 1xxx for assets and so on. */
function nextCode(d: Data, type: string, taken: Set<string>) {
  const base = { Asset: 1000, Liability: 2000, Equity: 3000, Income: 4000, Expense: 6000 }[type] ?? 9000
  const used = [...d.accounts.map(a => a.code), ...taken].map(Number).filter(n => n >= base && n < base + 1000)
  let n = Math.max(base, ...used) + 10
  n = Math.ceil(n / 10) * 10
  while (taken.has(String(n)) || d.accounts.some(a => a.code === String(n))) n += 10
  return String(n)
}

/** A value of one of the company's own lists (item categories, groups, cities), by its code or its name, as the server finds it. */
const listed = (d: Data, list: string, v: string) => (d.lists?.values ?? []).find(x => x.list === list && x.active && (lc(x.code) === lc(v) || lc(x.name) === lc(v)))
/** What a file uses that is not set up here yet, so it can be added together from the check: a value of a list, a level of the category tree, or an attribute of a category. */
export type MissingValue = { list: 'item_category' | 'item_group' | 'city'; name: string; parent?: string } | { list: 'node'; name: string; path: string[] } | { list: 'attribute'; name: string; path: string[]; unit: string }
export function missingValues(d: Data, kind: ImportKind, recs: ImportRecord[]): MissingValue[] {
  const out = new Map<string, MissingValue>()
  const want = (list: 'item_category' | 'item_group' | 'city', v: string | undefined, parent?: string) => { const name = v?.trim(); if (name && !listed(d, list, name)) out.set(`${list}|${lc(name)}`, { list, name, ...(parent ? { parent } : {}) }) }
  if (kind === 'items' && d.catalogue) {
    const gaps = catalogueGaps(d, recs.map(r => r.values), v => itemOf(d, v), v => byLists(d, v, itemOf(d, v)))
    return [...gaps.nodes.map(n => ({ list: 'node' as const, name: n.path[n.path.length - 1]!, path: n.path })), ...gaps.attrs.map(a => ({ list: 'attribute' as const, ...a }))]
  }
  if (kind === 'items') for (const r of recs) { want('item_category', r.values.category); want('item_group', r.values.group, r.values.category?.trim()) }
  if (kind === 'customers' || kind === 'suppliers') for (const r of recs) want('city', r.values.city, 'AE')
  return [...out.values()]
}
const itemOf = (d: Data, v: Record<string, string>) => { const sku = (v.sku ?? '').trim().toUpperCase(); return sku ? d.items.find(i => i.sku.toUpperCase() === sku) : undefined }
/** A category and group that are on the company's lists but not in the category tree yet: the server files the item and makes the
 *  place in the tree as it saves. Not enough once the row has more to file (a third level, attributes, a family). */
const byLists = (d: Data, v: Record<string, string>, it?: Item) => {
  if (it?.catId || v.sub2?.trim() || v.family?.trim() || attrsIn(v).length || !v.category?.trim() || !fileIn(d, v, it).missing.length) return false
  const cat = listed(d, 'item_category', v.category), grp = v.group?.trim() ? listed(d, 'item_group', v.group) : undefined
  return !!cat && (!v.group?.trim() || (!!grp && (!grp.parent || grp.parent === cat.code)))
}

/** Check every row against the company's data. Nothing is changed. */
/** The packs a row of the items file names, with what is filled in for each. */
const packsIn = (d: Data, v: Record<string, string>) => [1, 2, 3].flatMap(n => {
  const g = (k: string) => (v[`pack${n}${k}`] ?? '').trim()
  return ['Unit', 'Holds', 'Barcode', 'Price'].some(g) ? [{ n, uom: g('Unit') ? unitCode(d, g('Unit')) : '', factor: parseNum(g('Holds')) ?? undefined, barcode: codesIn(g('Barcode'))[0], codes: codesIn(g('Barcode')), price: parseNum(g('Price')) ?? undefined }] : []
})
/** The item's packs once the row is in: a pack it has is changed only in what the row fills in, and packs the row does not name stay. */
const mergePacks = (had: ItemUnit[] | undefined, packs: ReturnType<typeof packsIn>): ItemUnit[] => {
  const out = [...(had ?? [])]
  for (const { uom, factor, barcode, price } of packs) {
    if (!uom) continue
    const at = out.findIndex(u => u.uom === uom), patch = { ...(factor ? { factor } : {}), ...(barcode ? { barcode } : {}), ...(price !== undefined ? { price } : {}) }
    if (at >= 0) out[at] = { ...out[at]!, ...patch }; else out.push({ uom, factor: 0, ...patch })
  }
  return out
}
export function checkRows(d: Data, kind: ImportKind, recs: ImportRecord[], o: ImportOptions): CheckedRow[] {
  const out: CheckedRow[] = []
  const row = (r: ImportRecord, label: string): CheckedRow => { const c: CheckedRow = { line: r.line, values: r.values, status: 'new', label, errors: [], notes: [] }; out.push(c); return c }
  const num = (c: CheckedRow, key: string, label: string, { min = 0, int = false } = {}) => {
    const v = parseNum(c.values[key]); if (v === undefined) return undefined
    if (v === null) { c.errors.push(`${label} “${c.values[key]}” is not a number.`); return undefined }
    if (v < min) { c.errors.push(`${label} cannot be below ${min}.`); return undefined }
    if (int && !Number.isInteger(v)) { c.errors.push(`${label} must be a whole number.`); return undefined }
    return v
  }
  const date = (c: CheckedRow, key: string, label: string) => { const v = parseDate(c.values[key]); if (v === null) c.errors.push(`${label} “${c.values[key]}” is not a date. Use 2026-03-31 or 31/03/2026.`); return v ?? undefined }
  const existing = (c: CheckedRow, found: boolean, what: string) => { if (!found) return; if (o.mode === 'new-only') { c.status = 'skip'; c.notes.push(`${what} is already here: left as it is.`) } else c.status = 'update' }

  if (kind === 'items') {
    const seen = new Set<string>(), codes = new Set<string>()
    const owner = new Map([...d.items, ...(d.inactiveItems ?? [])].flatMap(i => barcodesOf(i).map(b => [b.barcode, i.sku.toUpperCase()] as const)))
    const oldOwner = new Map([...d.items, ...(d.inactiveItems ?? [])].filter(i => i.oldCode).map(i => [lc(i.oldCode!), i.sku.toUpperCase()])), oldSeen = new Set<string>()
    for (const r of recs) {
      const v = r.values, sku = (v.sku ?? '').trim().toUpperCase(), c = row(r, sku ? `${sku}${v.name ? ' · ' + v.name : ''}` : v.name || '(no SKU)')
      if (!sku) { c.errors.push('Enter the SKU.'); continue }
      if (seen.has(sku)) c.errors.push(`${sku} appears twice in the file.`); seen.add(sku)
      const it = d.items.find(i => i.sku.toUpperCase() === sku)
      existing(c, !!it, sku)
      if (!it && !v.name?.trim()) c.errors.push('Enter the item name.')
      const packs = packsIn(d, v)
      const own = codesIn(v.barcode)
      if (own.length > 1) for (const code of own) if (!BARCODE.test(code)) c.errors.push(`Barcode “${code}”: 4 to 40 letters, digits and dashes.`)
      for (const code of [...own, ...packs.flatMap(p => p.codes)]) {
        if (owner.has(code) && owner.get(code) !== sku) c.errors.push(`Barcode ${code} is already used by another item.`)
        if (codes.has(code)) c.errors.push(`Barcode ${code} appears twice in the file.`); codes.add(code)
      }
      const stockUnit = it?.uom ?? unitCode(d, v.uom || 'PCS')
      for (const p of packs) {
        const l = `Pack ${p.n}`, had = it?.uoms?.find(u => u.uom === p.uom)
        if (!p.uom) { c.errors.push(`${l}: enter its unit, such as BOX or CTN.`); continue }
        if (p.uom === stockUnit) { c.errors.push(`${l}: ${p.uom} is the stock unit itself. Its barcode goes in the Barcode column.`); continue }
        if (packs.some(x => x.n < p.n && x.uom === p.uom)) c.errors.push(`${l}: ${p.uom} is given twice.`)
        if (!simpleUnits(d).some(x => x.code === p.uom)) { if (/^[A-Z0-9.]{1,8}$/.test(p.uom)) c.notes.push(`Unit ${p.uom} will be added to Units of Measure.`); else c.errors.push(`Unit “${p.uom}” is not a unit code. Use a short code such as BOX or CTN.`) }
        const holds = num(c, `pack${p.n}Holds`, `${l} holds`, { int: true })
        num(c, `pack${p.n}Price`, `${l} price`)
        if (!v[`pack${p.n}Holds`] && !had) c.errors.push(`${l}: enter how many ${stockUnit} one ${p.uom} holds.`)
        if (holds !== undefined && holds < 2) c.errors.push(`${l}: one ${p.uom} must hold more than 1 ${stockUnit}.`)
        for (const code of p.codes) if (!BARCODE.test(code)) c.errors.push(`${l} barcode “${code}”: 4 to 40 letters, digits and dashes.`)
      }
      const after = mergePacks(it?.uoms, packs), sizes = after.map(u => u.factor)
      // only when the row changes a price or a pack: an item already out of step can still have its other columns updated
      const turned = packs.length ? packInverted(stockUnit, after, (a, b) => resolveFactor(d, a, b), !!it) : null
      if (turned) c.errors.push(turned.text)
      const priceBad = !turned && (v.price || packs.length) ? packPriceProblem(stockUnit, parseNum(v.price) ?? it?.price ?? 0, after) : null
      if (priceBad) c.errors.push(priceBad.text)
      if (packs.length && new Set(sizes).size < sizes.length) c.errors.push(`Two packs of ${sku} hold the same number of ${stockUnit}. Give each a different size.`)
      if (v.uom) {
        const u = unitCode(d, v.uom)
        if (it && u !== it.uom) c.errors.push(`The stock unit of ${sku} is ${it.uom} and cannot change.`)
        else if (!simpleUnits(d).some(x => x.code === u)) { if (/^[A-Z0-9.]{1,8}$/.test(u)) c.notes.push(`Unit ${u} will be added to Units of Measure.`); else c.errors.push(`Unit “${v.uom}” is not a unit code. Use a short code such as PCS or BOX.`) }
      }
      for (const [k, l] of [['cost', 'Standard cost'], ['price', 'List price'], ['minPrice', 'Bottom price']] as const) num(c, k, l)
      num(c, 'reorderLevel', 'Reorder level'); num(c, 'shelfLifeDays', 'Shelf life', { int: true })
      itemMore(d, c, it, o, { stockUnit, packs: after.map(u => u.uom), num: (k, l) => num(c, k, l) })
      const old = lc(v.oldCode ?? '')
      if (old) {
        if (oldOwner.has(old) && oldOwner.get(old) !== sku) c.errors.push(`Old system code ${v.oldCode} is already used by ${oldOwner.get(old)}.`)
        if (oldSeen.has(old)) c.errors.push(`Old system code ${v.oldCode} appears twice in the file.`); oldSeen.add(old)
      }
      if (o.catalogue && !d.catalogue) {
        const cat = v.category?.trim(), grp = v.group?.trim(), known = cat ? listed(d, 'item_category', cat) : undefined, g = grp ? listed(d, 'item_group', grp) : undefined
        if (cat && !known) c.errors.push(`Category “${cat}” is not in the item categories. Add it, then check again.`)
        if (grp && !g) c.errors.push(`Stock group “${grp}” is not in the item groups. Add it, then check again.`)
        else if (g?.parent && known && g.parent !== known.code) c.errors.push(`Stock group ${g.name} is under ${g.parent}, not ${known.code}.`)
      }
      if (o.catalogue) {
        if (yes(v.batchTracked) && !d.company.batchTracking) c.errors.push('Batch and expiry tracking is off for this company. Turn it on in Settings first.')
      }
      if (v.origin && !/^[A-Za-z]{2}$/.test(v.origin)) c.errors.push('Country of origin must be a two-letter code such as CN.')
      for (const [k, l] of [['batchTracked', 'Track batch'], ['serialTracked', 'Track serial'], ['hasExpiry', 'Has expiry date']] as const) if (v[k] && !yes(v[k]) && !no(v[k])) c.errors.push(`${l} must be Yes or No.`)
      const q = num(c, 'openingQty', 'Opening qty')
      if (q) {
        const wh = v.openingLocation ? findWh(d, v.openingLocation) : d.warehouses.find(w => w.id === o.wh)
        if (!wh) c.errors.push(v.openingLocation ? `Location “${v.openingLocation}” is not a warehouse here.` : 'Choose the default location for opening stock.')
        const rate = num(c, 'openingRate', 'Opening rate') ?? num(c, 'cost', 'Standard cost') ?? it?.cost
        if (!(rate && rate > 0)) c.errors.push('Enter the opening rate or the standard cost, so the stock has a value.')
        if (yes(v.batchTracked) || (it?.batchTracked && !no(v.batchTracked))) c.errors.push(`${sku} is tracked by batch: bring its stock in with the Opening stock import, which has the batch number.`)
        if (it?.hasVariants) c.errors.push(`${sku} is a template: enter stock against its variants.`)
        if (wh && it && hasOpening(d, it.sku, wh.id)) c.notes.push(`${sku} already has opening stock at ${wh.name}; this adds to it.`)
        if (!Number.isInteger(q) && simpleUnits(d).find(x => x.code === (it?.uom ?? unitCode(d, v.uom || 'PCS')))?.whole !== false) c.errors.push('Opening qty must be a whole number for this unit.')
        if (wh) c.notes.push(`Opening stock ${q} at ${wh.name}.`)
      }
    }
    for (const p of familyPlans(d, out, o)) for (const r of p.rows) {
      const c = out.find(x => x.line === r.line)!
      const stop = p.errors.get(r.line)
      if (stop) c.errors.push(...stop)
      else c.notes.push(p.here ? `Joins the product family ${p.here.name}.` : `Product family ${p.name} will be made, with this item in it.`)
    }
  }

  if (kind === 'opening-stock') {
    const seen = new Set<string>()
    for (const r of recs) {
      const v = r.values, code = (v.sku ?? '').trim()
      const it = d.items.find(i => lc(i.sku) === lc(code)) ?? d.items.find(i => unitBarcodes(i, i.uom).includes(code))
      const c = row(r, it ? `${it.sku} · ${it.name}` : code || '(no item)')
      if (!code) { c.errors.push('Enter the SKU.'); continue }
      if (!it) { c.errors.push(`No item ${code}. Import or add the item first.`); continue }
      if (it.hasVariants) c.errors.push(`${it.sku} is a template: enter stock against its variants.`)
      const wh = v.location ? findWh(d, v.location) : d.warehouses.find(w => w.id === o.wh)
      if (!wh) c.errors.push(v.location ? `Location “${v.location}” is not a warehouse here.` : 'Choose the default location.')
      const q = num(c, 'qty', 'Quantity')
      if (!q) c.errors.push('Enter a quantity above zero.')
      else if (!Number.isInteger(q) && simpleUnits(d).find(x => x.code === it.uom)?.whole !== false) c.errors.push('Quantity must be a whole number.')
      let rate = num(c, 'rate', 'Rate'); const value = num(c, 'value', 'Value')
      if (!rate && value && q) rate = round4(value / q)
      if (!(rate && rate > 0)) c.errors.push('Enter the rate or the value of the line.')
      const batch = (v.batch ?? '').trim().toUpperCase()
      if (it.batchTracked && !batch) c.errors.push(`${it.sku} is tracked by batch: enter the batch number.`)
      if (!it.batchTracked && batch) c.notes.push('Batch ignored: the item is not tracked by batch.')
      const exp = date(c, 'expiry', 'Expiry')
      if (exp && it.batchTracked && exp < o.date) c.errors.push(`Batch ${batch} expired on ${exp}: write it off as damage instead.`)
      const k = `${it.sku}|${wh?.id}|${it.batchTracked ? batch : ''}`
      if (seen.has(k)) c.errors.push(`${it.sku} appears twice for this location${batch ? ' and batch' : ''}. Combine the rows.`); seen.add(k)
      if (wh && hasOpening(d, it.sku, wh.id)) c.notes.push(`Already has opening stock at ${wh.name}; this adds to it.`)
      if (wh && q && rate) c.notes.push(`${q} ${it.uom} at ${wh.name} · AED ${round2(q * rate).toFixed(2)}`)
    }
  }

  if (kind === 'customers' || kind === 'suppliers') {
    const cust = kind === 'customers', firstOf = new Map<string, CheckedRow>(), refs = new Set<string>()
    for (const r of recs) {
      const v = r.values, name = (v.name ?? '').trim(), code = (v.code ?? '').trim()
      const p = findParty(d, kind, code, name), c = row(r, p ? `${p.code} · ${p.name}` : name || code || '(no name)')
      if (!name && !p) { c.errors.push('Enter the name.'); continue }
      // BRD BR-10: the type of party is one of two; a Designated Zone party needs its Free Zone Number
      if (cust && v.partyZone && !ZONE[lc(v.partyZone)]) c.errors.push('Type of party is Designated Zone or Not Applicable.')
      if (cust && ZONE[lc(v.partyZone ?? '')] === 'designated_zone' && !(v.freeZoneNo ?? '').trim() && !p?.freeZoneNo) c.errors.push('Enter the Free Zone Number: it is needed for a Designated Zone party.')
      const key = lc(p?.id ?? name), first = firstOf.get(key)
      if (first) c.notes.push(`More of ${name || p!.name}: only the opening balance on this row is used.`)
      else { firstOf.set(key, c); existing(c, !!p, p?.name ?? '') }
      // PF8-009: the same rule as the form and the server; a number already on the record is left alone, and so is a foreign one
      const trnNow = (v.trn ?? '').replace(/[\s-]/g, ''), uae = (d.company.country ?? 'ae').toLowerCase() === 'ae' && (p?.country || 'AE').toUpperCase() === 'AE'
      if (trnNow && trnNow !== p?.trn) { const wrong = uae ? textProblem('trn', trnNow) : /^\d{15}$/.test(trnNow) ? '' : 'TRN must be 15 digits.'; if (wrong) c.errors.push(wrong) }
      if (cust && (v.ctNo ?? '').trim().length > 15) c.errors.push('The CT registration number is at most 15 characters.')
      if (cust && (v.tradeLicenceExpiry ?? '').trim() && !/^\d{4}-\d{2}-\d{2}$/.test(v.tradeLicenceExpiry.trim())) c.errors.push('Trade licence expiry must be a date, as YYYY-MM-DD.')
      if (o.catalogue && v.city?.trim() && !listed(d, 'city', v.city)) c.errors.push(`City “${v.city.trim()}” is not in the cities. Add it, then check again.`)
      if (v.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.email)) c.errors.push(`Email “${v.email}” does not look right.`)
      const bad = textProblem('phone', v.phone, { code: v.phoneCode }); if (bad) c.errors.push(bad)
      if (v.currency && v.currency.toUpperCase() !== currencyCode() && !CURRENCIES.some(x => x.code === v.currency.toUpperCase())) c.errors.push(`Currency ${v.currency} is not set up.`)
      num(c, 'creditDays', 'Credit days', { int: true }); if (cust) num(c, 'creditLimit', 'Credit limit')
      const ob = parseNum(v.openingBalance)
      if (ob === null) c.errors.push(`Opening balance “${v.openingBalance}” is not a number.`)
      else if (ob && ob < 0) c.notes.push(`${cust ? 'Credit' : 'Debit'} balance of AED ${(-ob).toFixed(2)} not brought in: record it as an ${cust ? 'advance from the customer' : 'advance to the supplier'} after the import.`)
      else if (ob && ob > 0) {
        if (p && (cust ? d.invoices.some(i => i.customerId === p.id && i.opening) : d.bills.some(b => b.supplierId === p.id && b.opening))) c.errors.push(`${p.name} already has an opening balance. Change it in Finance › Opening Balances.`)
        const ref = (v.openingRef ?? '').trim()
        if (ref) { const k = `${key}|${lc(ref)}`; if (refs.has(k)) c.errors.push(`${ref} appears twice for this ${cust ? 'customer' : 'supplier'}.`); refs.add(k) }
        const dt = date(c, 'openingDate', 'Invoice date'), due = date(c, 'dueDate', 'Due date')
        if (dt && dt > o.date) c.errors.push(`The invoice date ${dt} is after the go-live date ${o.date}.`)
        if (dt && due && due < dt) c.errors.push('The due date is before the invoice date.')
        c.notes.push(`Opening ${cust ? 'receivable' : 'payable'} AED ${ob.toFixed(2)}${ref ? ` on ${ref}` : ''}.`)
      }
      if (first && c.status !== 'error' && !(ob && ob > 0)) { c.status = 'skip'; c.notes.push('Nothing to bring in on this row.') }
    }
  }

  if (kind === 'employees') {
    const seen = new Set<string>()
    for (const r of recs) {
      const v = r.values, name = (v.name ?? '').trim(), eno = (v.no ?? '').trim()
      const e = findEmp(d, eno, name), c = row(r, e ? `${e.no} · ${e.name}` : `${eno ? eno + ' · ' : ''}${name || '(no name)'}`)
      if (!name && !e) { c.errors.push('Enter the name.'); continue }
      const k = lc(eno || name); if (seen.has(k)) c.errors.push(`${eno || name} appears twice in the file.`); seen.add(k)
      existing(c, !!e, e?.name ?? '')
      if (!e) for (const [f, l] of [['department', 'department'], ['designation', 'job title'], ['joinDate', 'joining date'], ['basic', 'basic salary']] as const) if (!v[f]?.trim()) c.errors.push(`Enter the ${l}.`)
      if (v.branch && !findBranch(d, v.branch)) c.errors.push(`Branch “${v.branch}” is not set up.`)
      for (const [f, l] of [['basic', 'Basic salary'], ['housing', 'Housing allowance'], ['transport', 'Transport allowance'], ['other', 'Other allowance'], ['leaveBalance', 'Leave balance']] as const) num(c, f, l)
      for (const [f, l] of [['joinDate', 'Joining date'], ['eidExpiry', 'Emirates ID expiry'], ['visaExpiry', 'Visa expiry'], ['passportExpiry', 'Passport expiry']] as const) date(c, f, l)
      const iban = (v.iban ?? '').replace(/\s/g, '').toUpperCase()
      if (iban.startsWith('AE') && !/^AE\d{21}$/.test(iban)) c.errors.push('A UAE IBAN is AE followed by 21 digits.')
      for (const [f, k] of [['phone', 'phone'], ['email', 'email'], ['passportNo', 'passport'], ['laborCardNo', 'labourCard'], ['routingCode', 'routing']] as const) { const bad = textProblem(k, v[f]); if (bad) c.errors.push(bad) }
      if (v.eidNo && !/^784-?\d{4}-?\d{7}-?\d$/.test(v.eidNo.trim())) c.errors.push('Emirates ID number should look like 784-1990-1234567-1.')
      if (v.status && !['active', 'on leave', 'left'].includes(lc(v.status))) c.errors.push('Status must be Active, On leave or Left.')
      // on the server a person is paid by bank with a full IBAN and labour card, or in cash until those are entered
      if (o.catalogue) {
        if (e?.status === 'Left') { c.status = 'error'; c.errors.push(`${e.name} has left. The record is closed.`) }
        if (['left', 'on leave'].includes(lc(v.status ?? ''))) c.errors.push(lc(v.status!) === 'left' ? 'People who have left are not brought in.' : 'Bring them in as Active, then record the leave in HR › Leave.')
        const joined = parseDate(v.joinDate); if (joined && joined > today()) c.errors.push('The joining date cannot be in the future.')
        const basic = parseNum(v.basic); if (basic === 0) c.errors.push('Enter the basic salary.')
        const bank = iban || e?.iban
        if (bank && !/^AE\d{21}$/.test(bank)) { if (!iban.startsWith('AE')) c.errors.push('Enter the UAE IBAN for salary by bank: AE and 21 digits.') }
        else if (bank && !v.laborCardNo?.trim() && !e?.laborCardNo) c.errors.push('Enter the labour card no.: the WPS salary file needs it with the IBAN.')
        else if (!bank && !e) c.notes.push('No IBAN: paid in cash until the bank details are entered.')
      }
      const vis = parseDate(v.visaExpiry); if (vis && vis < today()) c.notes.push(`Visa expired on ${vis}: shows in Visas & Documents.`)
    }
  }

  if (kind === 'accounts') {
    const seen = new Set<string>()
    for (const r of recs) {
      const v = r.values, code = (v.code ?? '').trim(), name = (v.name ?? '').trim().replace(/\s+/g, ' ')
      const a = (code ? d.accounts.find(x => x.code === code) : undefined) ?? (name ? d.accounts.find(x => lc(x.name) === lc(name)) : undefined)
      const c = row(r, `${code || a?.code || 'new'} · ${name || a?.name || ''}`)
      if (!name) { c.errors.push('Enter the account name.'); continue }
      if (seen.has(lc(name)) || (code && seen.has(code))) c.errors.push(`${code || name} appears twice in the file.`); seen.add(lc(name)); if (code) seen.add(code)
      const g = findGroup(d, v.group ?? '')
      if (!g) c.errors.push(v.group ? `Group “${v.group}” is not in the chart of accounts. Use one such as Bank Accounts, Current Liabilities or Indirect Expenses.` : 'Enter the group it goes under.')
      existing(c, !!a, a ? `${a.code} ${a.name}` : '')
      if (a && g && a.type !== g.type) c.errors.push(`${a.name} is a ${a.type.toLowerCase()} account and cannot go under ${g.name}.`)
      if (a?.system && c.status === 'update') c.notes.push('A system account: only its group is changed.')
      if (!a && code && !/^\d{3,6}$/.test(code)) c.errors.push('The code should be 3 to 6 digits.')
      if (!a && allGroups(d).some(x => lc(x.name) === lc(name))) c.errors.push(`“${name}” is a group name. Use a different account name.`)
      if (!a && !code && g) c.notes.push(`Gets the next free ${g.type.toLowerCase()} code.`)
    }
  }

  if (kind === 'units') {
    const seen = new Set<string>()
    for (const r of recs) {
      const v = r.values, code = (v.code ?? '').trim().toUpperCase(), u = simpleUnits(d).find(x => x.code === code), c = row(r, code || '(no unit)')
      if (!code) { c.errors.push('Enter the unit.'); continue }
      if (!/^[A-Z0-9]{1,10}$/.test(code)) c.errors.push('A unit is up to 10 letters or digits, such as BOX or KG.')
      if (seen.has(code)) c.errors.push(`${code} appears twice in the file.`); seen.add(code)
      if ((v.uqc ?? '').trim().length > 10) c.errors.push('A UQC is up to 10 characters.')
      existing(c, !!u, u ? `${u.code} · ${u.name}` : '')
      if (u && v.whole && yes(v.whole) !== u.whole) c.notes.push('Whole units only is kept as it is: documents already use it.')
    }
  }

  if (kind === 'ledger-balances') {
    const seen = new Set<string>()
    for (const r of recs) {
      const v = r.values, a = findAccount(d, v.account ?? ''), c = row(r, a ? `${a.code} · ${a.name}` : v.account || '(no account)')
      if (!a) { c.errors.push(v.account ? `No account “${v.account}”. Import the chart of accounts first.` : 'Enter the account.'); continue }
      if (seen.has(a.code)) c.errors.push(`${a.code} appears twice. Combine the rows.`); seen.add(a.code)
      if (a.code === ACC.ar || a.code === ACC.ap) c.errors.push('Bring receivables and payables in with the Customers and Suppliers imports, so each can be collected or paid.')
      if (a.code === ACC.inventory) c.errors.push('Bring stock in with Opening stock, so each item has a quantity and cost.')
      if (a.code === ACC.opening) c.errors.push('Opening Balance Equity is worked out: leave it out.')
      const dr = parseNum(v.debit), cr = parseNum(v.credit)
      if (dr === null || cr === null) c.errors.push('Debit and credit must be numbers.')
      else if (!dr && !cr) { c.status = 'skip'; c.notes.push('No balance.') }
      else if ((dr ?? 0) < 0 || (cr ?? 0) < 0) c.errors.push('Enter amounts without a minus sign: use the other column instead.')
      else if (dr && cr) c.notes.push(`Net ${dr > cr ? 'debit' : 'credit'} of AED ${Math.abs(dr - cr).toFixed(2)}.`)
    }
  }

  // rows that would post stock or balances need an open go-live date
  const dp = dateProblem(d, o.date)
  if (dp) for (const c of out) if (c.status !== 'skip' && c.status !== 'error' && (kind === 'opening-stock' || kind === 'ledger-balances' || (kind === 'items' && parseNum(c.values.openingQty)) || ((kind === 'customers' || kind === 'suppliers') && (parseNum(c.values.openingBalance) ?? 0) > 0))) c.errors.push(dp)
  for (const c of out) if (c.errors.length) c.status = 'error'
  return out
}
/** Opening stock entered here: the demo lists its entries, the server marks the stock move itself. */
const hasOpening = (d: Data, sku: string, wh: string) => { const ids = new Set(d.openings.map(o => o.id)); return d.movements.some(m => m.kind === 'OPENING' && m.sku === sku && m.wh === wh && (ids.has(m.docId) || m.srvId != null)) }

/** The checks of the columns added with the single-sheet template: place in the tree, attributes, type, VAT, default units, expiry. */
function itemMore(d: Data, c: CheckedRow, it: Item | undefined, o: ImportOptions, x: { stockUnit: string; packs: string[]; num: (k: string, l: string) => number | undefined }) {
  const v = c.values, has = (k: string) => !!v[k]?.trim()
  if (has('sub2') && !has('group')) c.errors.push('Sub category 2 needs the sub category (stock group) above it.')
  let catId = it?.catId
  if (d.catalogue && !byLists(d, v, it)) {
    const f = fileIn(d, v, it)
    for (const p of f.missing.slice(-1)) c.errors.push(`${p.length === 1 ? 'Category' : 'Sub category'} “${p.join(' › ')}” is not in the item categories. Add it, then check again.`)
    if (f.off) c.errors.push(`${f.off} is inactive. Choose another category, or switch it on in Item Categories.`)
    if (has('group') && !f.path.length) {
      const g = listed(d, 'item_group', v.group!)
      if (has('sub2')) c.errors.push('Enter the category above the sub category.')
      else if (!g) c.errors.push(`Stock group “${v.group}” is not in the item groups. Enter its category too, then check again.`)
    }
    if (f.node) catId = f.node.id
    if (f.missing.length) catId = undefined
    const s = specIn(d, v, catId)
    c.errors.push(...s.errors)
    if (catId) {
      for (const a of s.unknown) c.errors.push(`Attribute “${a.label}” is not set for ${catNode(d, catId)?.path}. Add it, then check again.`)
      // the server asks for these on a new item, and when an item moves to another category
      if (!it || catId !== it.catId) {
        const none = effectiveAttrs(d, catId).filter(a => a.required && !specValue(s.spec, a.name) && !specValue(it?.spec, a.name))
        if (none.length) c.errors.push(`${catNode(d, catId)?.path} needs ${none.map(a => a.name).join(', ')}.`)
      }
    }
  } else c.errors.push(...specIn(d, v, catId).errors)
  if (!o.catalogue && has('sub2')) c.notes.push('Sub category 2 is kept in the online edition only.')
  const fam = it && (o.families ?? []).find(f => f.variants.some(x => x.sku === it.sku))
  if (fam) {
    const mine = fam.variants.find(x => x.sku === it!.sku)!.values, now = specIn(d, v, catId).spec
    for (const a of fam.attributes) { const want = specValue(now, a.name); if (want && lc(want) !== lc(specValue(mine, a.name))) c.errors.push(`${a.name} of ${it!.sku} is set by its product family ${fam.name}. Change it in Item Variants.`) }
  }
  if (it && has('family') && !(fam && [lc(fam.name), lc(fam.sku)].includes(lc(v.family!)))) c.notes.push(`${it.sku} is already here on its own: it is updated, and stays outside the product family.`)

  const word = has('kind') ? kindIn(v.kind!) : undefined
  if (has('kind') && word === undefined) c.errors.push(`Item type “${v.kind}” must be Stock item, Service or Non-stock item.`)
  const kind = word ?? it?.kind ?? ''
  if (kind) {
    const what = kind === 'service' ? 'a service' : 'a non-stock item'
    if (!o.catalogue && word) c.notes.push(`Comes in as a stock item: ${what} is kept in the online edition only.`)
    else {
      if ((parseNum(v.reorderLevel) ?? 0) > 0) c.errors.push(`Reorder level is for stock items only: leave it blank for ${what}.`)
      for (const [k, l] of [['batchTracked', 'Track batch'], ['serialTracked', 'Track serial'], ['hasExpiry', 'Has expiry date']] as const) if (yes(v[k])) c.errors.push(`${l} is for stock items only: choose No for ${what}.`)
      if ((parseNum(v.openingQty) ?? 0) > 0) c.errors.push(`Opening qty is for stock items only: leave it blank for ${what}.`)
      if (has('family')) c.errors.push(`Product family is for stock items only: leave it blank for ${what}.`)
    }
  }
  if (has('vat') && !taxIn(v.vat!, o.taxCodes)) c.errors.push(`VAT “${v.vat}” must be VAT 5%, VAT 0% or Exempt.`)
  for (const [k, l] of [['buyUom', 'Buying unit'], ['sellUom', 'Selling unit']] as const) if (has(k)) {
    const u = unitCode(d, v[k]!)
    if (u !== x.stockUnit && !x.packs.includes(u)) c.errors.push(`${l} ${v[k]} must be the stock unit (${x.stockUnit}) or one of its packs${x.packs.length ? ` (${x.packs.filter(Boolean).join(', ')})` : ''}.`)
  }
  if (yes(v.hasExpiry) && !(has('batchTracked') ? yes(v.batchTracked) : it?.batchTracked)) c.errors.push('Expiry dates are kept per batch: set Track batch to Yes too.')
  const min = parseNum(v.minPrice) ?? it?.minPrice ?? 0, price = parseNum(v.price) ?? it?.price ?? 0
  if (o.catalogue && (has('minPrice') || has('price')) && min > 0 && price > 0 && min > price) c.errors.push('Bottom price cannot be above the list price.')
  for (const [k, l, max] of [['partNumber', 'Maker’s part no.', 60], ['oldCode', 'Old system code', 40], ['bin', 'Shelf / bin', 30], ['description', 'Long description', 2000]] as const) if ((v[k] ?? '').trim().length > max) c.errors.push(`${l} is longer than ${max} characters.`)
}
/** The product families the new rows make or join. Rows the family's own checks stop are named in each plan's errors. */
export function familyPlans(d: Data, rows: CheckedRow[], o: ImportOptions): FamilyPlan[] {
  const fam = rows.filter(r => r.status === 'new' && r.values.family?.trim() && r.values.sku?.trim())
  if (!fam.length) return []
  const here = o.catalogue ? o.families ?? [] : demoFamilies(d)
  const taken = [...d.items, ...(d.inactiveItems ?? [])].map(i => i.sku).concat(o.familySkus ?? [], rows.map(r => (r.values.sku ?? '').trim()))
  return planFamilies(fam.map(r => ({ family: r.values.family!, row: { line: r.line, sku: r.values.sku!.trim().toUpperCase(), spec: specIn(d, r.values, d.catalogue ? fileIn(d, r.values).node?.id : undefined).spec, cost: parseNum(r.values.cost) ?? 0, price: parseNum(r.values.price) ?? 0 } })), here, taken)
}

/* ---------------- posting ---------------- */
export interface ImportResult { kind: ImportKind; created: number; updated: number; skipped: number; failed: number; posted: string[]; refs: string[] }

function joinDemoFamily(d: Data, p: FamilyPlan) {
  const first = d.items.find(i => i.sku === p.rows[0]!.sku)!
  let t = d.items.find(i => i.sku === p.sku && i.hasVariants)
  if (!t) { t = { sku: p.sku, name: p.name, barcode: '', uom: first.uom, category: first.category, group: first.group, cost: first.cost, price: first.price, reorderLevel: 0, hasVariants: true, attributes: p.vary.map(name => ({ name, values: [] })) }; d.items.push(t) }
  for (const r of p.rows) {
    const it = d.items.find(i => i.sku === r.sku)!, attrs: Record<string, string> = {}
    for (const a of t.attributes!) {
      const value = specValue(r.spec, a.name)
      let had = a.values.find(x => lc(x.value) === lc(value))
      if (!had) {
        const base = value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5) || 'V'
        let code = base
        for (let k = 2; a.values.some(x => x.code === code); k++) code = `${base}${k}`
        had = { value, code }; a.values.push(had)
      }
      attrs[a.name] = had.value
    }
    Object.assign(it, { variantOf: t.sku, attrs })
  }
}
/** Bring in every row that passed the checks. Rows with errors are left out. Throws (and nothing is kept) if a row fails while posting. */
export function applyRows(d: Data, kind: ImportKind, rows: CheckedRow[], o: ImportOptions, by: string): ImportResult {
  const ok = rows.filter(r => r.status === 'new' || r.status === 'update')
  const res: ImportResult = { kind, created: 0, updated: 0, skipped: rows.filter(r => r.status === 'skip').length, failed: rows.filter(r => r.status === 'error').length, posted: [], refs: [] }
  const at = (r: CheckedRow, fn: () => void) => { try { fn() } catch (e) { fail(`Row ${r.line} (${r.label}): ${(e as Error).message}`) } }
  const n = (s?: string) => { const v = parseNum(s); return v == null ? undefined : v }
  const set = <T extends object>(obj: T, patch: Partial<T>) => { for (const [k, v] of Object.entries(patch)) if (v !== undefined && v !== '') (obj as Record<string, unknown>)[k] = v; return obj }

  if (kind === 'items') {
    const open: OpeningLine[] = [], plans = o.catalogue ? [] : familyPlans(d, ok, o)
    for (const r of ok) at(r, () => {
      const v = r.values, sku = v.sku.trim().toUpperCase()
      if (v.uom) { const u = unitCode(d, v.uom); if (!simpleUnits(d).some(x => x.code === u)) addUnit(d, { code: u, whole: !['KG', 'MTR', 'LTR'].includes(u) }) }
      const patch: Partial<Item> = set({} as Partial<Item>, {
        name: v.name?.trim(), barcode: codesIn(v.barcode)[0], category: v.category?.trim(), group: v.group?.trim(), cost: n(v.cost), price: n(v.price), reorderLevel: n(v.reorderLevel), minPrice: n(v.minPrice),
        brand: v.brand?.trim(), hsCode: v.hsCode?.trim(), origin: v.origin?.trim().toUpperCase(), shelfLifeDays: n(v.shelfLifeDays),
        batchTracked: v.batchTracked ? yes(v.batchTracked) : undefined, serialTracked: v.serialTracked ? yes(v.serialTracked) : undefined,
        partNumber: v.partNumber?.trim(), oldCode: v.oldCode?.trim(), bin: v.bin?.trim(), description: v.description?.trim(), hasExpiry: v.hasExpiry ? yes(v.hasExpiry) : undefined,
        taxCode: v.vat?.trim() ? taxIn(v.vat, o.taxCodes) : undefined,
      })
      const cur = itemOf(d, v), word = v.kind?.trim() ? kindIn(v.kind) : undefined
      if (o.catalogue && word !== undefined) patch.kind = word || undefined
      const node = d.catalogue && !byLists(d, v, cur) ? fileIn(d, v, cur).node : undefined
      if (node) {
        // as the server fills them in: the first two levels are the stock category and the stock group
        const [top, second] = chainOf(d.catalogue!.nodes, node.id)
        Object.assign(patch, { catId: node.id, category: top?.listCode ?? top?.name ?? '', group: second?.listCode ?? '' })
      }
      const spec = specIn(d, v, node?.id ?? cur?.catId).spec
      if (Object.keys(spec).length) {
        const kept = Object.entries(cur?.spec ?? {}).filter(([k]) => !specValue(spec, k))
        patch.spec = { ...Object.fromEntries(kept), ...spec }
      }
      if (r.status === 'update') { updateItem(d, d.items.find(i => i.sku.toUpperCase() === sku)!.sku, patch); res.updated++ }
      else {
        // the server has the category and the group on lists of their own: a category is not a group, so a blank group stays blank there
        const category = patch.category || (o.catalogue ? '' : 'General')
        addItem(d, { name: sku, barcode: '', cost: 0, price: 0, reorderLevel: 0, ...patch, sku, uom: v.uom ? unitCode(d, v.uom) : 'PCS', category, group: patch.group || (o.catalogue ? '' : category) })
        res.created++
      }
      const packs = packsIn(d, v)
      withCodes(d.items.find(i => i.sku.toUpperCase() === sku)!, d.items.find(i => i.sku.toUpperCase() === sku)!.uom, codesIn(v.barcode))
      const buy = v.buyUom?.trim() ? unitCode(d, v.buyUom) : undefined, sell = v.sellUom?.trim() ? unitCode(d, v.sellUom) : undefined
      if (packs.length || buy || sell) {
        for (const p of packs) if (!simpleUnits(d).some(x => x.code === p.uom)) addUnit(d, { code: p.uom, whole: true })
        const it = d.items.find(i => i.sku.toUpperCase() === sku)!
        saveItemUnits(d, it.sku, mergePacks(it.uoms, packs), buy ?? it.buyUom, sell ?? it.sellUom)
        for (const p of packs) withCodes(it, p.uom, p.codes)
      }
      res.refs.push(sku)
      const q = n(v.openingQty)
      if (q && q > 0) {
        const wh = (v.openingLocation ? findWh(d, v.openingLocation) : d.warehouses.find(w => w.id === o.wh))!
        const it = d.items.find(i => i.sku === sku)!
        open.push({ sku, wh: wh.id, qty: q, cost: n(v.openingRate) || it.cost })
      }
    })
    // the browser demo keeps its families in the books; on the server they are made through its own calls (importServer.ts)
    if (!o.catalogue) for (const p of plans) joinDemoFamily(d, p)
    if (open.length) res.posted.push(postOpeningStock(d, { date: o.date, lines: open, note: 'Imported with the items' }, by).no)
  }

  if (kind === 'opening-stock' && ok.length) {
    const lines: OpeningLine[] = ok.map(r => {
      const v = r.values, it = d.items.find(i => lc(i.sku) === lc(v.sku)) ?? d.items.find(i => unitBarcodes(i, i.uom).includes(v.sku.trim()))!
      const qty = n(v.qty)!, rate = n(v.rate) || round4((n(v.value) ?? 0) / qty)
      return { sku: it.sku, wh: (v.location ? findWh(d, v.location) : d.warehouses.find(w => w.id === o.wh))!.id, qty, cost: rate, batch: it.batchTracked ? v.batch?.trim() : undefined, expiry: it.batchTracked ? parseDate(v.expiry) ?? undefined : undefined }
    })
    const r = postOpeningStock(d, { date: o.date, lines, note: 'Imported from a file' }, by)
    res.created = lines.length; res.posted.push(r.no)
  }

  if (kind === 'customers' || kind === 'suppliers') {
    const cust = kind === 'customers', idOf = new Map<string, string>()
    const invoices: { customerId: string; ref: string; date: string; dueDate: string; amount: number }[] = [], bills: { supplierId: string; ref: string; date: string; dueDate: string; amount: number }[] = []
    for (const r of rows.filter(x => x.status !== 'error')) at(r, () => {
      const v = r.values, name = (v.name ?? '').trim(), p0 = findParty(d, kind, (v.code ?? '').trim(), name)
      const key = lc(p0?.id ?? name)
      let pid = idOf.get(key) ?? idOf.get(lc(name))
      if (!pid) {
        const patch: Partial<Party> = set({} as Partial<Party>, { name, contact: v.contact, phone: v.phone, email: v.email, city: v.city, trn: v.trn?.replace(/[\s-]/g, ''), creditDays: n(v.creditDays), currency: v.currency && v.currency.toUpperCase() !== currencyCode() ? v.currency.toUpperCase() : undefined, ...(cust ? { creditLimit: n(v.creditLimit), category: v.category } : {}),
          ...(cust ? { tin: v.tin, peppolId: v.peppolId, partyZone: v.partyZone ? ZONE[lc(v.partyZone)] : undefined, freeZoneNo: v.freeZoneNo, dlnIssuer: v.dlnIssuer, dln: v.dln, dinIssuer: v.dinIssuer, din: v.din,
            agencyId: v.agencyId, legalAgencyId: v.legalAgencyId, tradeLicenceNo: v.tradeLicenceNo, agencyName: v.agencyName, ctNo: v.ctNo?.trim(), tradeLicenceExpiry: v.tradeLicenceExpiry?.trim() } : {}) })
        if (p0) { if (r.status === 'update') { updateParty(d, kind, p0.id, patch); res.updated++ } pid = p0.id }
        else if (r.status === 'new') { pid = addParty(d, kind, { name, contact: '', phone: '', email: '', city: '', trn: '', creditDays: 30, ...(cust ? { stage: 'Customer' as const } : {}), ...patch }).id; res.created++ }
        if (pid) { idOf.set(key, pid); idOf.set(lc(name), pid) }
      }
      const ob = n(v.openingBalance)
      if (pid && ob && ob > 0 && (r.status === 'new' || r.status === 'update' || r.notes.some(x => x.startsWith('More of')))) {
        const p = d[kind].find(x => x.id === pid)!, dt = parseDate(v.openingDate) || o.date
        const row = { ref: (v.openingRef ?? '').trim(), date: dt, dueDate: parseDate(v.dueDate) || addDays(dt, p.creditDays ?? 30), amount: round2(ob) }
        if (cust) invoices.push({ customerId: pid, ...row }); else bills.push({ supplierId: pid, ...row })
      }
      if (pid) res.refs.push(d[kind].find(x => x.id === pid)!.code)
    })
    if (invoices.length || bills.length) res.posted.push(postOpeningBalances(d, { date: o.date, accounts: [], invoices, bills }, by).no)
  }

  if (kind === 'employees') {
    for (const r of ok) at(r, () => {
      const v = r.values, e0 = findEmp(d, (v.no ?? '').trim(), (v.name ?? '').trim())
      const br = v.branch ? findBranch(d, v.branch) : undefined
      const status = v.status ? (({ active: 'Active', 'on leave': 'On leave', left: 'Left' } as Record<string, EmpStatus>)[lc(v.status)]) : undefined
      const patch: Partial<Employee> = set({} as Partial<Employee>, {
        name: v.name?.trim(), nationality: v.nationality, department: v.department, designation: v.designation, branchId: br?.id, joinDate: parseDate(v.joinDate) ?? undefined, status,
        email: v.email, phone: v.phone, basic: n(v.basic), housing: n(v.housing), transport: n(v.transport), other: n(v.other), eidNo: v.eidNo,
        visaExpiry: parseDate(v.visaExpiry) ?? undefined, eidExpiry: parseDate(v.eidExpiry) ?? undefined, passportExpiry: parseDate(v.passportExpiry) ?? undefined,
        laborCardNo: v.laborCardNo, bank: v.bank, iban: v.iban?.replace(/\s/g, '').toUpperCase(), routingCode: v.routingCode, leaveBalance: n(v.leaveBalance),
      })
      if (e0) { Object.assign(e0, patch); res.updated++; res.refs.push(e0.no); return }
      const next = Math.max(0, ...d.employees.map(e => Number(e.no.replace(/\D/g, '')) || 0)) + 1
      const no = v.no?.trim() || `EMP-${String(next).padStart(3, '0')}`
      if (d.employees.some(e => lc(e.no) === lc(no))) fail(`Employee number ${no} is already used.`)
      const e: Employee = {
        id: uid('emp'), no, name: '', nationality: 'Not stated', department: '', designation: '', branchId: d.branches[0]?.id ?? '', joinDate: o.date, status: 'Active', email: '', phone: '',
        basic: 0, housing: 0, transport: 0, other: 0, visaExpiry: '', eidExpiry: '', passportExpiry: '', laborCardNo: '', bank: '', iban: '', routingCode: '', leaveBalance: 0, advance: 0, ...patch,
      }
      d.employees.push(e); res.created++; res.refs.push(no)
    })
  }

  if (kind === 'accounts') {
    const taken = new Set<string>()
    for (const r of ok) at(r, () => {
      const v = r.values, name = v.name.trim().replace(/\s+/g, ' '), g = findGroup(d, v.group)!
      const a = (v.code ? d.accounts.find(x => x.code === v.code.trim()) : undefined) ?? d.accounts.find(x => lc(x.name) === lc(name))
      if (a && a.type !== g.type) fail(`${a.name} is under ${a.type.toLowerCase()} groups. To move it to ${g.name}, change its group in Chart of Accounts.`)
      if (a) { updateAccount(d, a.code, a.system ? { groupId: g.id } : { name, groupId: g.id }); res.updated++; res.refs.push(a.code); return }
      const code = v.code?.trim() || nextCode(d, g.type, taken)
      taken.add(code)
      addAccountUnder(d, { code, name, groupId: g.id }); res.created++; res.refs.push(code)
      // a bank or cash ledger is offered for receipts, payments and reconciliation
      if (['g-bank', 'g-cash'].includes(g.id) || ['g-bank', 'g-cash'].includes(g.parentId ?? '')) d.accounts.find(x => x.code === code)!.bank = true
    })
  }

  if (kind === 'units') {
    for (const r of ok) at(r, () => {
      const v = r.values, code = v.code.trim().toUpperCase()
      if (r.status === 'new') { addUnit(d, { code, name: v.name?.trim() || undefined, whole: v.whole ? yes(v.whole) : true }); res.created++ } else res.updated++
      setUnitUqc(d, code, { name: v.name, uqc: v.uqc ?? undefined })
      res.refs.push(code)
    })
  }

  if (kind === 'ledger-balances' && ok.length) {
    const accounts = ok.map(r => { const a = findAccount(d, r.values.account)!; const dr = n(r.values.debit) ?? 0, cr = n(r.values.credit) ?? 0; return { account: a.code, debit: dr > cr ? round2(dr - cr) : 0, credit: cr > dr ? round2(cr - dr) : 0 } })
    res.posted.push(postOpeningBalances(d, { date: o.date, accounts, invoices: [], bills: [] }, by).no)
    res.created = accounts.length
  }

  if (res.created || res.updated || res.posted.length) audit(d, by, uid('imp'), nextNo(d, 'IMP'), 'Data imported', `${importDef(kind).label}: ${res.created} new, ${res.updated} updated${res.skipped ? `, ${res.skipped} skipped` : ''}${res.failed ? `, ${res.failed} with errors left out` : ''}${res.posted.length ? ` · posted ${res.posted.join(', ')}` : ''}`)
  return res
}

/* ---------------- several imports in one go (a Tally export) ---------------- */
export interface ImportPart { kind: ImportKind; recs: ImportRecord[] }
/** The order parts must go in: accounts before their balances, items before their stock. */
export const IMPORT_ORDER: ImportKind[] = ['accounts', 'customers', 'suppliers', 'units', 'items', 'opening-stock', 'employees', 'ledger-balances']
export interface BundleResult { checks: { kind: ImportKind; rows: CheckedRow[] }[]; results: ImportResult[] }
/** Check and bring in each part in turn, so later parts see what earlier ones added (a ledger's balance needs the ledger).
 *  On a copy of the data this is the preview; on the real data it is the import. */
export function runBundle(d: Data, parts: ImportPart[], o: ImportOptions, by: string): BundleResult {
  const out: BundleResult = { checks: [], results: [] }
  for (const k of IMPORT_ORDER) for (const p of parts.filter(x => x.kind === k && x.recs.length)) {
    const rows = checkRows(d, k, p.recs, o)
    out.checks.push({ kind: k, rows })
    out.results.push(applyRows(d, k, rows, o, by))
  }
  return out
}
/** What a run would do, without changing the company's data. */
export function previewBundle(d: Data, parts: ImportPart[], o: ImportOptions, by: string): BundleResult & { error?: string } {
  const copy = structuredClone(d)
  try { return runBundle(copy, parts, o, by) } catch (e) { return { checks: [], results: [], error: (e as Error).message } }
}

/* ---------------- templates and current data ---------------- */
export const templateHeader = (k: ImportKind) => importDef(k).cols.map(c => c.label + (c.required ? ' *' : ''))
const familyName = (d: Data, i: Item) => { const sku = i.variantOf ?? i.familySku; return sku ? [...d.items, ...(d.inactiveItems ?? [])].find(x => x.sku === sku)?.name ?? sku : '' }
/** The records already here, in the template's columns: download, correct in Excel and import back. */
export function exportRows(d: Data, k: ImportKind): string[][] {
  const S = (v: unknown) => (v == null ? '' : String(v))
  const yn = (b?: boolean) => (b ? 'Yes' : 'No')
  if (k === 'items') return d.items.filter(i => !i.hasVariants).map(i => [i.sku, i.name, unitBarcodes(i, i.uom).join(', '), i.uom, i.category, i.group, S(i.cost), S(i.price), S(i.reorderLevel), S(i.minPrice), S(i.brand), S(i.hsCode), S(i.origin), yn(i.batchTracked), S(i.shelfLifeDays || ''), yn(i.serialTracked), '', '', '',
    ...[0, 1, 2].flatMap(k => { const u = [...(i.uoms ?? [])].sort((a, b) => a.factor - b.factor)[k]; return u ? [u.uom, S(u.factor), unitBarcodes(i, u.uom).join(', '), S(u.price)] : ['', '', '', ''] }),
    KIND_LABEL[i.kind ?? ''], i.catId ? chainOf(d.catalogue?.nodes ?? [], i.catId)[2]?.name ?? '' : '', S(i.buyUom), S(i.sellUom), ...attrCells(d, i), familyName(d, i), taxName(i.taxCode), S(i.partNumber), S(i.oldCode), S(i.bin), i.batchTracked ? yn(i.hasExpiry) : '', S(i.description)])
  if (k === 'customers' || k === 'suppliers') return d[k].filter(p => !p.internal).map(p => [p.code, p.name, p.contact, p.phone, p.email, p.city, p.trn, S(p.creditDays), ...(k === 'customers' ? [S(p.creditLimit || ''), S(p.category)] : []), p.currency ?? currencyCode(), '', '', '', '',
    ...(k === 'customers' ? [p.tin, p.peppolId, ZONE_LABEL[p.partyZone ?? ''] ?? '', p.freeZoneNo, p.dlnIssuer, p.dln, p.dinIssuer, p.din, p.agencyId, p.legalAgencyId, p.tradeLicenceNo, p.agencyName, p.ctNo, p.tradeLicenceExpiry].map(S) : [])])
  if (k === 'employees') return d.employees.map(e => [e.no, e.name, e.nationality, e.department, e.designation, d.branches.find(b => b.id === e.branchId)?.code ?? '', e.joinDate, e.email, e.phone, S(e.basic), S(e.housing), S(e.transport), S(e.other), S(e.eidNo), e.eidExpiry, e.visaExpiry, e.passportExpiry, e.laborCardNo, e.bank, e.iban, e.routingCode, S(e.leaveBalance), e.status])
  if (k === 'accounts') return d.accounts.map(a => [a.code, a.name, allGroups(d).find(g => g.id === a.groupId)?.name ?? ''])
  if (k === 'units') return simpleUnits(d).map(u => [u.code, u.name, yn(u.whole), u.uqc ?? ''])
  return []
}
/** A few made-up rows that pass the checks on the sample company, to try the screen. */
export function sampleRows(d: Data, k: ImportKind): string[][] {
  const wh = d.warehouses[0]?.code ?? '', wh2 = d.warehouses[1]?.code ?? wh, it = d.items.find(i => !i.hasVariants && !i.batchTracked), bt = d.items.find(i => i.batchTracked)
  const nx = (p: string) => { let n = 1; while (d.items.some(i => i.sku === `${p}-${String(n).padStart(3, '0')}`)) n++; return `${p}-${String(n).padStart(3, '0')}` }
  const s1 = nx('MIG'), s2 = `MIG-${String(Number(s1.slice(4)) + 1).padStart(3, '0')}`
  switch (k) {
    case 'items': return [
      [s1, 'LED Flood Light 100W', '', 'Nos', 'Lighting', 'Outdoor Lighting', '88', '135', '10', '', 'Opple', '9405.40.00', 'CN', 'No', '', 'No', '24', wh, '86.50', 'CTN', '6', '', '780'],
      [s2, 'Cable Tray 300mm', '', 'MTR', 'Electrical', 'Cable Management', '21', '34', '50', '', '', '7308.90.00', 'AE', 'No', '', 'No', '', '', ''],
      ...(it ? [[it.sku, '', '', '', '', '', '', String(round2(it.price * 1.05)), '', '', '', '', '', '', '', '', '', '', '']] : []),
    ]
    case 'opening-stock': return [
      ...(it ? [[it.sku, wh2, '15', String(it.cost), '', '', '']] : []),
      ...(bt ? [[bt.sku, wh, '30', String(bt.cost), '', 'LOT-MIG-01', addDays(today(), 300)]] : []),
      ['NO-SUCH-ITEM', wh, '5', '10', '', '', ''],
    ]
    case 'customers': return [
      ['', 'Al Noor Electromechanical LLC', 'Faisal Noor', '+971 4 555 0181', 'ap@alnoor-em.ae', 'Dubai', '100398765400003', '45', '75000', 'Contractor', 'AED', '18400', 'OLD-INV-5512', addDays(today(), -40), ''],
      ['', 'Al Noor Electromechanical LLC', '', '', '', '', '', '', '', '', '', '6250', 'OLD-INV-5530', addDays(today(), -12), ''],
      ['', 'Sharjah Fitout Works', 'Hamid Raza', '+971 6 555 0199', 'hamid@sfw.ae', 'Sharjah', '1234', '30', '', 'Fit-out', 'AED', '', '', '', ''],
    ]
    case 'suppliers': return [
      ['', 'Foshan Brightway Lighting Co.', 'Lily Chen', '+86 757 5550 1122', 'sales@brightway.cn', 'Foshan', '', '60', 'USD', '9600', 'BW-24-771', addDays(today(), -25), ''],
      ['', 'Emirates Cable Factory', 'Suresh Pillai', '+971 6 555 0133', 'orders@ecf.ae', 'Sharjah', '100244466600003', '30', 'AED', '4300', '', '', ''],
    ]
    case 'employees': return [
      ['', 'Joseph Mathew', 'Indian', 'Warehouse', 'Forklift Operator', d.branches[0]?.code ?? '', '2022-09-12', 'joseph.m@example.ae', '+971 55 555 0144', '2200', '900', '300', '0', '784-1991-7654321-2', addDays(today(), 400), addDays(today(), 400), '2031-01-31', '98765432', 'Emirates NBD', 'AE070260001015555012345', '302620122', '9', 'Active'],
      ['', 'Aisha Rahman', 'Pakistani', 'Accounts', 'Accountant', d.branches[1]?.code ?? '', '01/02/2024', 'aisha.r@example.ae', '+971 50 555 0161', '6500', '2500', '600', '0', '', addDays(today(), 20), addDays(today(), 20), '2029-05-10', '', 'ADCB', 'AE12345', '', '14', ''],
    ]
    case 'units': return [['BOX', 'Box', 'Yes', 'BOX'], ['SQM', 'Square metre', 'No', 'MTK']]
    case 'accounts': return [['', 'Generator Rental', 'Indirect Expenses'], ['', 'RAKBANK Current A/c', 'Bank Accounts'], ['', 'Staff Visa Deposits', 'Deposits (Asset)']]
    case 'ledger-balances': return [['1110', '42500', ''], ['1120', '3150', ''], ['3000', '', '250000'], ['1200', '1000', '']]
  }
}
