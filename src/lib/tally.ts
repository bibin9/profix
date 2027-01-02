/* Migration from Tally (Tally.ERP 9 and TallyPrime). In Tally: Gateway of Tally › Export › Masters (or Display More
   Reports › List of Accounts › Export), format XML, with "All masters". The file holds groups, ledgers with their opening
   balances (bill-wise for parties), stock groups, units, godowns and stock items with opening stock by godown and batch.
   Here it becomes the same rows as the Excel imports, so every row is checked the same way before anything is posted:
     ledgers under Sundry Debtors      → Customers, with each open bill as an opening invoice
     ledgers under Sundry Creditors    → Suppliers, with each open bill as an opening bill
     every other ledger                → Chart of accounts (under the matching Tally group) and its opening balance
     stock items                       → Items, and their opening stock by godown and batch
   Tally writes debit balances as negative amounts and credit balances as positive ones. */
import type { Data } from './types'
import { allGroups } from './coa'
import { ACC } from './accounting'
import type { ImportPart, ImportRecord } from './dataimport'
import { parseDate, parseNum, unitCode } from './dataimport'
import { round2, round4 } from './util'

/* ---------------- a small XML reader (enough for Tally's plain files) ---------------- */
export interface XNode { tag: string; attrs: Record<string, string>; kids: XNode[]; text: string }
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
// eslint-disable-next-line no-control-regex -- Tally pads empty values with control characters such as &#4;
const decode = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e.toLowerCase()] ?? m)).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim()
export function parseXml(xml: string): XNode {
  const root: XNode = { tag: '#root', attrs: {}, kids: [], text: '' }
  const stack = [root]
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*)\s*(\/?)>|([^<]+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(xml))) {
    const top = stack[stack.length - 1]
    if (m[1] !== undefined) { top.text += m[1]; continue }
    if (m[6] !== undefined) { top.text += m[6]; continue }
    if (!m[3]) continue
    const tag = m[3].toUpperCase()
    if (m[2]) { // closing tag: pop back to the matching one (tolerates stray tags)
      const i = stack.map(n => n.tag).lastIndexOf(tag)
      if (i > 0) stack.length = i
      continue
    }
    const attrs: Record<string, string> = {}
    for (const a of (m[4] ?? '').matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1].toUpperCase()] = decode(a[2] ?? a[3] ?? '')
    const node: XNode = { tag, attrs, kids: [], text: '' }
    top.kids.push(node)
    if (!m[5]) stack.push(node)
  }
  const fin = (n: XNode) => { n.text = decode(n.text); n.kids.forEach(fin) }
  fin(root)
  return root
}
const kid = (n: XNode | undefined, tag: string) => n?.kids.find(k => k.tag === tag)
const kids = (n: XNode | undefined, tag: string) => n?.kids.filter(k => k.tag === tag) ?? []
const txt = (n: XNode | undefined, ...tags: string[]) => { for (const t of tags) { const v = kid(n, t)?.text; if (v && v !== 'Not Applicable' && v !== '\u0004 Not Applicable') return v } return '' }
function findAll(n: XNode, tag: string, out: XNode[] = []) { for (const k of n.kids) { if (k.tag === tag) out.push(k); else findAll(k, tag, out) } return out }
/** The master's name, and its aliases (TallyPrime keeps them in LANGUAGENAME.LIST). */
function names(n: XNode) {
  const list = kids(kid(kid(n, 'LANGUAGENAME.LIST'), 'NAME.LIST'), 'NAME').map(x => x.text).filter(Boolean)
  const name = n.attrs.NAME || list[0] || txt(n, 'NAME')
  return { name, aliases: list.filter(x => x !== name) }
}
/** "100 Nos", "-1,250.00", "12.50/Nos" → the number. */
const qtyOf = (s: string) => { const m = s.replace(/,/g, '').match(/-?\d+(\.\d+)?/); return m ? Number(m[0]) : 0 }
/** The amount in the base currency: a foreign balance is written "-$100.00 @ AED 3.67/$ = -AED 367.00". */
const amt = (s: string) => { const v = (s.includes('=') ? s.slice(s.lastIndexOf('=') + 1) : s).trim(), n = parseNum(v.replace(/^(\(-\)|-)?\s*[^\d.,-]*/, '')) ?? 0; return /^(\(-\)|-)/.test(v) ? -Math.abs(n) : n }

/* ---------------- what is in the file ---------------- */
export interface TallyLedger { name: string; parent: string; root: string; opening: number; bills: { ref: string; date: string; amount: number; days?: number }[]; phone: string; email: string; contact: string; city: string; trn: string; creditDays?: number; creditLimit?: number }
export interface TallyItem { name: string; alias: string; group: string; category: string; unit: string; cost: number; price: number; hs: string; batchwise: boolean; lots: { godown: string; batch: string; qty: number; value: number; expiry: string }[] }
export interface TallyFile { company: string; groups: number; ledgers: TallyLedger[]; items: TallyItem[]; godowns: string[]; units: string[]; vouchers: number }

/** Tally's reserved groups that are not one of ours, mapped to the group they belong with here. */
const TALLY_GROUP: Record<string, string> = {
  'bank od a/c': 'Loans (Liability)', 'bank occ a/c': 'Loans (Liability)', 'secured loans': 'Loans (Liability)', 'unsecured loans': 'Loans (Liability)',
  'suspense a/c': 'Current Liabilities', 'branch / divisions': 'Current Liabilities', 'misc. expenses (asset)': 'Current Assets', 'capital account': 'Capital Account',
}

export function readTally(xml: string, d: Data): TallyFile {
  if (!/<ENVELOPE|<TALLYMESSAGE|<LEDGER|<STOCKITEM/i.test(xml)) throw new Error('This does not look like a Tally XML export. In Tally choose Export › Masters, format XML.')
  const root = parseXml(xml)
  const ours = new Map(allGroups(d).map(g => [g.name.toLowerCase(), g.name]))
  // a user group chains up to a reserved group: Retail Debtors › Sundry Debtors
  const parentOf = new Map(findAll(root, 'GROUP').map(g => [names(g).name.toLowerCase(), txt(g, 'PARENT')]))
  const rootGroup = (p: string) => {
    let g = p
    for (let i = 0; i < 25 && g; i++) {
      const k = g.toLowerCase()
      if (ours.has(k)) return ours.get(k)!
      if (TALLY_GROUP[k]) return TALLY_GROUP[k]
      const up = parentOf.get(k); if (!up || up.toLowerCase() === 'primary') break; g = up
    }
    return ''
  }
  const ledgers: TallyLedger[] = findAll(root, 'LEDGER').map(l => {
    const { name } = names(l), parent = txt(l, 'PARENT')
    const addr = kids(kid(l, 'ADDRESS.LIST'), 'ADDRESS').map(a => a.text).filter(Boolean)
    const mail = kid(l, 'LEDMAILINGDETAILS.LIST')
    const days = (s: string) => { const n = qtyOf(s); return /day/i.test(s) || /^\d+$/.test(s.trim()) ? n : undefined }
    const trn = [txt(l, 'VATTINNUMBER', 'TRNNUMBER', 'VATREGISTRATIONNUMBER', 'TAXREGISTRATIONNUMBER', 'PARTYGSTIN')].map(x => x.replace(/[\s-]/g, ''))[0]
    return {
      name, parent, root: rootGroup(parent), opening: amt(txt(l, 'OPENINGBALANCE')),
      bills: kids(l, 'BILLALLOCATIONS.LIST').map(b => ({ ref: txt(b, 'NAME'), date: parseDate(txt(b, 'BILLDATE')) || '', amount: amt(txt(b, 'OPENINGBALANCE')), days: days(txt(b, 'BILLCREDITPERIOD')) })).filter(b => b.amount),
      phone: txt(l, 'LEDGERMOBILE', 'LEDGERPHONE'), email: txt(l, 'EMAIL'), contact: txt(l, 'LEDGERCONTACT'),
      city: txt(mail, 'STATE') || txt(l, 'LEDSTATENAME', 'STATENAME') || addr[addr.length - 1] || '',
      trn: /^1\d{14}$/.test(trn) ? trn : '', creditDays: days(txt(l, 'BILLCREDITPERIOD')), creditLimit: Math.abs(amt(txt(l, 'CREDITLIMIT'))) || undefined,
    }
  }).filter(l => l.name)
  const topGroup = new Map(findAll(root, 'STOCKGROUP').map(g => [names(g).name, txt(g, 'PARENT')]))
  const topOf = (g: string) => { let x = g; for (let i = 0; i < 20; i++) { const up = topGroup.get(x); if (!up || up === 'Primary') return x; x = up } return x }
  const godowns = new Set(findAll(root, 'GODOWN').map(g => names(g).name).filter(Boolean))
  const items: TallyItem[] = findAll(root, 'STOCKITEM').map(s => {
    const { name, aliases } = names(s), unit = txt(s, 'BASEUNITS'), group = txt(s, 'PARENT')
    const rate = (list: string) => { const r = kids(s, list).map(x => txt(x, 'RATE')).filter(Boolean).at(-1); return r ? qtyOf(r) : 0 }
    let lots = kids(s, 'BATCHALLOCATIONS.LIST').map(b => ({ godown: txt(b, 'GODOWNNAME') || 'Main Location', batch: txt(b, 'BATCHNAME'), qty: qtyOf(txt(b, 'OPENINGBALANCE')), value: Math.abs(amt(txt(b, 'OPENINGVALUE'))), expiry: parseDate(txt(b, 'EXPIRYPERIOD')) || '' })).filter(b => b.qty)
    if (!lots.length && qtyOf(txt(s, 'OPENINGBALANCE'))) lots = [{ godown: 'Main Location', batch: '', qty: qtyOf(txt(s, 'OPENINGBALANCE')), value: Math.abs(amt(txt(s, 'OPENINGVALUE'))), expiry: '' }]
    lots.forEach(b => { godowns.add(b.godown); if (b.batch === 'Primary Batch') b.batch = '' })
    const hs = txt(s, 'HSNCODE') || txt(kid(s, 'GSTDETAILS.LIST'), 'HSNCODE')
    return { name, alias: aliases[0] ?? txt(s, 'PARTNO'), group: group && group !== 'Primary' ? group : '', category: txt(s, 'CATEGORY') || (group && group !== 'Primary' ? topOf(group) : ''), unit, cost: rate('STANDARDCOSTLIST.LIST'), price: rate('STANDARDPRICELIST.LIST'), hs, batchwise: /^yes$/i.test(txt(s, 'ISBATCHWISEON')), lots }
  }).filter(i => i.name)
  const units = [...new Set(findAll(root, 'UNIT').map(u => names(u).name).concat(items.map(i => i.unit)).filter(Boolean))]
  const company = findAll(root, 'SVCURRENTCOMPANY')[0]?.text ?? ''
  return { company, groups: parentOf.size, ledgers, items, godowns: [...godowns], units, vouchers: findAll(root, 'VOUCHER').length }
}

/** A Tally godown to one of our warehouses: same name, else one sharing the first word (Sharjah Store → Sharjah Warehouse), else the default. */
export function guessWarehouse(d: Data, godown: string, fallback: string) {
  const g = godown.toLowerCase(), w1 = g.split(/\s+/)[0]
  return d.warehouses.find(w => w.name.toLowerCase() === g || w.code.toLowerCase() === g)?.id
    ?? (w1 && !['main', 'primary', 'default'].includes(w1) ? d.warehouses.find(w => w.name.toLowerCase().split(/\s+/).includes(w1))?.id : undefined)
    ?? fallback
}
/** A SKU from the Tally name when the item has no alias or part number: "LED Bulb 9W" → LED-BULB-9W. */
export function skuFrom(name: string, taken: Set<string>) {
  const base = name.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24).replace(/-$/, '') || 'ITEM'
  let s = base, n = 2
  while (taken.has(s)) s = `${base.slice(0, 21)}-${n++}`
  taken.add(s)
  return s
}

export interface TallySummary { customers: number; suppliers: number; accounts: number; balances: number; items: number; lots: number; skipped: string[] }
/** The Tally file as import parts. `godownMap` says which warehouse each godown's stock goes to. */
export function tallyParts(t: TallyFile, d: Data, godownMap: Record<string, string>): { parts: ImportPart[]; summary: TallySummary } {
  const rec = (values: Record<string, string>, line: number): ImportRecord => ({ line, values })
  const customers: ImportRecord[] = [], suppliers: ImportRecord[] = [], accounts: ImportRecord[] = [], balances: ImportRecord[] = [], items: ImportRecord[] = [], stock: ImportRecord[] = []
  const skipped: string[] = []
  const S = (n?: number) => (n == null ? '' : String(round2(n)))
  t.ledgers.forEach((l, i) => {
    const line = i + 1
    if (l.root === 'Sundry Debtors' || l.root === 'Sundry Creditors') {
      const cust = l.root === 'Sundry Debtors', sign = cust ? -1 : 1 // a customer owes us a debit (negative in Tally)
      const base = { name: l.name, contact: l.contact, phone: l.phone, email: l.email, city: l.city, trn: l.trn, creditDays: S(l.creditDays), ...(cust ? { creditLimit: S(l.creditLimit) } : {}) }
      // what the bills do not cover is on account in Tally: it comes in too, so the balance is right
      const rest = l.bills.length ? round2(l.opening - l.bills.reduce((s, b) => s + b.amount, 0)) : 0
      const bills = l.bills.length ? [...l.bills, ...(rest ? [{ ref: 'On account', date: '', amount: rest, days: undefined }] : [])] : l.opening ? [{ ref: '', date: '', amount: l.opening, days: undefined }] : []
      const out = cust ? customers : suppliers
      if (!bills.length) out.push(rec(base, line))
      bills.forEach((b, j) => out.push(rec({ ...(j ? { name: l.name } : base), openingBalance: S(sign * b.amount), openingRef: b.ref, openingDate: b.date, dueDate: '' }, line)))
      return
    }
    const lname = l.name.toLowerCase()
    // Tally's own ledgers: the profit carried forward is retained earnings here; Cash is the petty cash account
    const known = lname === 'profit & loss a/c' ? ACC.retained : lname === 'cash' ? ACC.cash : d.accounts.find(a => a.name.toLowerCase() === lname)?.code
    if (l.root === 'Stock-in-Hand') { skipped.push(`${l.name}: stock comes from the stock items`); return }
    if (!l.root && !known) { skipped.push(`${l.name}: group “${l.parent}” is not a Tally group we know`); return }
    if (!known) accounts.push(rec({ code: '', name: l.name, group: l.root }, line))
    if (l.opening) balances.push(rec({ account: known ?? l.name, debit: l.opening < 0 ? S(-l.opening) : '', credit: l.opening > 0 ? S(l.opening) : '' }, line))
  })
  const taken = new Set(d.items.map(i => i.sku))
  t.items.forEach((it, i) => {
    const line = i + 1
    const existing = d.items.find(x => x.name.toLowerCase() === it.name.toLowerCase())
    const sku = existing?.sku ?? (it.alias ? skuFrom(it.alias, taken) : skuFrom(it.name, taken))
    const qty = it.lots.reduce((s, b) => s + b.qty, 0), val = it.lots.reduce((s, b) => s + b.value, 0)
    items.push(rec({ sku, name: it.name, uom: existing ? '' : unitCode(d, it.unit || 'PCS'), category: it.category, group: it.group, cost: S(it.cost || (qty ? val / qty : 0)) || '', price: S(it.price || undefined), hsCode: it.hs, batchTracked: it.batchwise ? 'Yes' : '' }, line))
    for (const b of it.lots) stock.push(rec({ sku, location: godownMap[b.godown] ?? '', qty: String(b.qty), rate: String(round4(b.value / b.qty)), value: '', batch: it.batchwise ? (b.batch || 'PRIMARY') : '', expiry: b.expiry }, line))
  })
  const parts: ImportPart[] = [
    { kind: 'accounts', recs: accounts }, { kind: 'customers', recs: customers }, { kind: 'suppliers', recs: suppliers },
    { kind: 'items', recs: items }, { kind: 'opening-stock', recs: stock }, { kind: 'ledger-balances', recs: balances },
  ]
  return { parts, summary: { customers: new Set(customers.map(c => c.values.name)).size, suppliers: new Set(suppliers.map(c => c.values.name)).size, accounts: accounts.length, balances: balances.length, items: items.length, lots: stock.length, skipped } }
}

/** A small Tally export (a made-up company) to try the migration with. Debits are negative, as Tally writes them. */
export const sampleTallyXml = (t = new Date()) => { const ago = (n: number) => new Date(t.getTime() - n * 86400000).toISOString().slice(0, 10).replace(/-/g, ''); return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
 <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>
 <BODY><IMPORTDATA>
  <REQUESTDESC><REPORTNAME>All Masters</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>Desert Rose Electricals LLC</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC>
  <REQUESTDATA>
   <TALLYMESSAGE xmlns:UDF="TallyUDF"><GROUP NAME="Retail Debtors" ACTION="Create"><PARENT>Sundry Debtors</PARENT></GROUP></TALLYMESSAGE>
   <TALLYMESSAGE xmlns:UDF="TallyUDF"><GROUP NAME="Office Expenses" ACTION="Create"><PARENT>Indirect Expenses</PARENT></GROUP></TALLYMESSAGE>
   <TALLYMESSAGE xmlns:UDF="TallyUDF"><UNIT NAME="Nos"><ISSIMPLEUNIT>Yes</ISSIMPLEUNIT></UNIT></TALLYMESSAGE>
   <TALLYMESSAGE xmlns:UDF="TallyUDF"><UNIT NAME="Mtr"><ISSIMPLEUNIT>Yes</ISSIMPLEUNIT></UNIT></TALLYMESSAGE>
   <TALLYMESSAGE xmlns:UDF="TallyUDF"><GODOWN NAME="Main Location"><PARENT/></GODOWN></TALLYMESSAGE>
   <TALLYMESSAGE xmlns:UDF="TallyUDF"><GODOWN NAME="Sharjah Store"><PARENT/></GODOWN></TALLYMESSAGE>
   <TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="Mashreq Bank Current A/c" ACTION="Create"><PARENT>Bank Accounts</PARENT><OPENINGBALANCE>-120000.00</OPENINGBALANCE></LEDGER></TALLYMESSAGE>
   <TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="Cash" ACTION="Create"><PARENT>Cash-in-Hand</PARENT><OPENINGBALANCE>-4500.00</OPENINGBALANCE></LEDGER></TALLYMESSAGE>
   <TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="Partner Capital A/c" ACTION="Create"><PARENT>Capital Account</PARENT><OPENINGBALANCE>66240.00</OPENINGBALANCE></LEDGER></TALLYMESSAGE>
   <TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="Vehicle Loan - Mashreq" ACTION="Create"><PARENT>Secured Loans</PARENT><OPENINGBALANCE>50000.00</OPENINGBALANCE></LEDGER></TALLYMESSAGE>
   <TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="Profit &amp; Loss A/c" ACTION="Create"><PARENT>Primary</PARENT><OPENINGBALANCE>30000.00</OPENINGBALANCE></LEDGER></TALLYMESSAGE>
   <TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="Office Rent Deposit" ACTION="Create"><PARENT>Deposits (Asset)</PARENT><OPENINGBALANCE>-10000.00</OPENINGBALANCE></LEDGER></TALLYMESSAGE>
   <TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="Stationery &amp; Printing" ACTION="Create"><PARENT>Office Expenses</PARENT><OPENINGBALANCE>0</OPENINGBALANCE></LEDGER></TALLYMESSAGE>
   <TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="Closing Stock" ACTION="Create"><PARENT>Stock-in-Hand</PARENT></LEDGER></TALLYMESSAGE>
   <TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="Al Wasl Contracting LLC" ACTION="Create"><PARENT>Retail Debtors</PARENT><LEDGERCONTACT>Imran Qadir</LEDGERCONTACT><LEDGERPHONE>+971 4 555 0171</LEDGERPHONE><EMAIL>accounts@alwasl-contracting.ae</EMAIL><LEDSTATENAME>Dubai</LEDSTATENAME><VATTINNUMBER>100456789000003</VATTINNUMBER><BILLCREDITPERIOD>45 Days</BILLCREDITPERIOD><CREDITLIMIT>-60000.00</CREDITLIMIT><ISBILLWISEON>Yes</ISBILLWISEON><OPENINGBALANCE>-18000.00</OPENINGBALANCE>
    <BILLALLOCATIONS.LIST><NAME>DRE/2526/0412</NAME><BILLDATE>${ago(50)}</BILLDATE><OPENINGBALANCE>-12000.00</OPENINGBALANCE><BILLCREDITPERIOD>45 Days</BILLCREDITPERIOD></BILLALLOCATIONS.LIST>
    <BILLALLOCATIONS.LIST><NAME>DRE/2526/0448</NAME><BILLDATE>${ago(26)}</BILLDATE><OPENINGBALANCE>-6000.00</OPENINGBALANCE><BILLCREDITPERIOD>45 Days</BILLCREDITPERIOD></BILLALLOCATIONS.LIST>
   </LEDGER></TALLYMESSAGE>
   <TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="Fujairah Marine Services" ACTION="Create"><PARENT>Sundry Debtors</PARENT><LEDGERCONTACT>Saeed Al Hammadi</LEDGERCONTACT><LEDGERMOBILE>+971 50 555 0188</LEDGERMOBILE><LEDSTATENAME>Fujairah</LEDSTATENAME><BILLCREDITPERIOD>30 Days</BILLCREDITPERIOD><OPENINGBALANCE>-9500.00</OPENINGBALANCE></LEDGER></TALLYMESSAGE>
   <TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="Gulf Cables Industries" ACTION="Create"><PARENT>Sundry Creditors</PARENT><LEDGERCONTACT>Prakash Nair</LEDGERCONTACT><EMAIL>sales@gulfcables.ae</EMAIL><LEDSTATENAME>Sharjah</LEDSTATENAME><VATTINNUMBER>100222333400003</VATTINNUMBER><BILLCREDITPERIOD>60 Days</BILLCREDITPERIOD><OPENINGBALANCE>22000.00</OPENINGBALANCE>
    <BILLALLOCATIONS.LIST><NAME>GCI-88213</NAME><BILLDATE>${ago(45)}</BILLDATE><OPENINGBALANCE>22000.00</OPENINGBALANCE></BILLALLOCATIONS.LIST>
   </LEDGER></TALLYMESSAGE>
   <TALLYMESSAGE xmlns:UDF="TallyUDF"><STOCKGROUP NAME="Electrical" ACTION="Create"><PARENT>Primary</PARENT></STOCKGROUP></TALLYMESSAGE>
   <TALLYMESSAGE xmlns:UDF="TallyUDF"><STOCKGROUP NAME="Lamps" ACTION="Create"><PARENT>Electrical</PARENT></STOCKGROUP></TALLYMESSAGE>
   <TALLYMESSAGE xmlns:UDF="TallyUDF"><STOCKGROUP NAME="Cables" ACTION="Create"><PARENT>Electrical</PARENT></STOCKGROUP></TALLYMESSAGE>
   <TALLYMESSAGE xmlns:UDF="TallyUDF"><STOCKGROUP NAME="Consumables" ACTION="Create"><PARENT>Primary</PARENT></STOCKGROUP></TALLYMESSAGE>
   <TALLYMESSAGE xmlns:UDF="TallyUDF"><STOCKITEM NAME="LED Bulb 9W E27" ACTION="Create"><PARENT>Lamps</PARENT><BASEUNITS>Nos</BASEUNITS><OPENINGBALANCE> 500 Nos</OPENINGBALANCE><OPENINGVALUE>-2100.00</OPENINGVALUE><OPENINGRATE>4.20/Nos</OPENINGRATE>
    <STANDARDPRICELIST.LIST><DATE>20260401</DATE><RATE>8.50/Nos</RATE></STANDARDPRICELIST.LIST>
    <BATCHALLOCATIONS.LIST><GODOWNNAME>Main Location</GODOWNNAME><BATCHNAME>Primary Batch</BATCHNAME><OPENINGBALANCE> 500 Nos</OPENINGBALANCE><OPENINGVALUE>-2100.00</OPENINGVALUE><OPENINGRATE>4.20/Nos</OPENINGRATE></BATCHALLOCATIONS.LIST>
   </STOCKITEM></TALLYMESSAGE>
   <TALLYMESSAGE xmlns:UDF="TallyUDF"><STOCKITEM NAME="Copper Cable 2.5 sq mm" ACTION="Create"><PARENT>Cables</PARENT><BASEUNITS>Mtr</BASEUNITS><OPENINGBALANCE> 1200 Mtr</OPENINGBALANCE><OPENINGVALUE>-2220.00</OPENINGVALUE>
    <STANDARDCOSTLIST.LIST><DATE>20260401</DATE><RATE>1.85/Mtr</RATE></STANDARDCOSTLIST.LIST><STANDARDPRICELIST.LIST><DATE>20260401</DATE><RATE>2.90/Mtr</RATE></STANDARDPRICELIST.LIST>
    <BATCHALLOCATIONS.LIST><GODOWNNAME>Main Location</GODOWNNAME><BATCHNAME>Primary Batch</BATCHNAME><OPENINGBALANCE> 800 Mtr</OPENINGBALANCE><OPENINGVALUE>-1480.00</OPENINGVALUE></BATCHALLOCATIONS.LIST>
    <BATCHALLOCATIONS.LIST><GODOWNNAME>Sharjah Store</GODOWNNAME><BATCHNAME>Primary Batch</BATCHNAME><OPENINGBALANCE> 400 Mtr</OPENINGBALANCE><OPENINGVALUE>-740.00</OPENINGVALUE></BATCHALLOCATIONS.LIST>
   </STOCKITEM></TALLYMESSAGE>
   <TALLYMESSAGE xmlns:UDF="TallyUDF"><STOCKITEM NAME="Silicone Sealant Clear 300ml" ACTION="Create"><PARENT>Consumables</PARENT><BASEUNITS>Nos</BASEUNITS><ISBATCHWISEON>Yes</ISBATCHWISEON><OPENINGBALANCE> 200 Nos</OPENINGBALANCE><OPENINGVALUE>-1920.00</OPENINGVALUE>
    <BATCHALLOCATIONS.LIST><GODOWNNAME>Main Location</GODOWNNAME><BATCHNAME>SL-2411</BATCHNAME><OPENINGBALANCE> 120 Nos</OPENINGBALANCE><OPENINGVALUE>-1140.00</OPENINGVALUE><EXPIRYPERIOD>31-Mar-2028</EXPIRYPERIOD></BATCHALLOCATIONS.LIST>
    <BATCHALLOCATIONS.LIST><GODOWNNAME>Main Location</GODOWNNAME><BATCHNAME>SL-2502</BATCHNAME><OPENINGBALANCE> 80 Nos</OPENINGBALANCE><OPENINGVALUE>-780.00</OPENINGVALUE><EXPIRYPERIOD>30-Sep-2028</EXPIRYPERIOD></BATCHALLOCATIONS.LIST>
   </STOCKITEM></TALLYMESSAGE>
  </REQUESTDATA>
 </IMPORTDATA></BODY>
</ENVELOPE>
` }
