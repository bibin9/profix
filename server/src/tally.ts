/*
 * Reading a Tally export (Tally.ERP 9 and TallyPrime): Gateway of Tally › Export › Masters, format XML, "All masters".
 * Ported from the PROfix prototype (src/lib/tally.ts) for the server. The file holds groups, ledgers with their
 * opening balances (bill-wise for parties), stock groups, units, godowns and stock items with opening stock by
 * godown and batch. Tally writes debit balances as negative amounts and credit balances as positive ones.
 */

export interface XNode { tag: string; attrs: Record<string, string>; kids: XNode[]; text: string }
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
// eslint-disable-next-line no-control-regex -- Tally pads empty values with control characters such as &#4;
const decode = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e.toLowerCase()] ?? m)).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim()

/** A small XML reader, enough for Tally's plain files (no external entities, no DTDs). */
export function parseXml(xml: string): XNode {
  const root: XNode = { tag: '#root', attrs: {}, kids: [], text: '' }
  const stack = [root]
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*)\s*(\/?)>|([^<]+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(xml))) {
    const top = stack[stack.length - 1]!
    if (m[1] !== undefined) { top.text += m[1]; continue }
    if (m[6] !== undefined) { top.text += m[6]; continue }
    if (!m[3]) continue
    const tag = m[3].toUpperCase()
    if (m[2]) {
      const i = stack.map(n => n.tag).lastIndexOf(tag)
      if (i > 0) stack.length = i
      continue
    }
    const attrs: Record<string, string> = {}
    for (const a of (m[4] ?? '').matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]!.toUpperCase()] = decode(a[2] ?? a[3] ?? '')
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
const txt = (n: XNode | undefined, ...tags: string[]) => { for (const t of tags) { const v = kid(n, t)?.text; if (v && !/^\W*Not Applicable$/.test(v)) return v } return '' }
function findAll(n: XNode, tag: string, out: XNode[] = []) { for (const k of n.kids) { if (k.tag === tag) out.push(k); else findAll(k, tag, out) } return out }
function names(n: XNode) {
  const list = kids(kid(kid(n, 'LANGUAGENAME.LIST'), 'NAME.LIST'), 'NAME').map(x => x.text).filter(Boolean)
  const name = n.attrs.NAME || list[0] || txt(n, 'NAME')
  return { name, aliases: list.filter(x => x !== name) }
}
/** "100 Nos", "-1,250.00", "12.50/Nos" → the number. */
const num = (s: string) => { const m = s.replace(/,/g, '').match(/-?\d+(\.\d+)?/); return m ? Number(m[0]) : 0 }
const MONTHS: Record<string, string> = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' }
/** Tally dates: 20260401, 1-Apr-2026, 01-04-2026, 2026-04-01 → YYYY-MM-DD. */
export function tallyDate(s: string): string {
  const t = s.trim()
  let m = t.match(/^(\d{4})(\d{2})(\d{2})$/); if (m) return `${m[1]}-${m[2]}-${m[3]}`
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/); if (m) return t
  m = t.match(/^(\d{1,2})[-/ ]([A-Za-z]{3})[A-Za-z]*[-/ ](\d{2,4})$/)
  if (m && MONTHS[m[2]!.toLowerCase()]) return `${m[3]!.length === 2 ? '20' + m[3] : m[3]}-${MONTHS[m[2]!.toLowerCase()]}-${m[1]!.padStart(2, '0')}`
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/); if (m) return `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`
  return ''
}

/** Tally's reserved groups and the account type each belongs to here. */
export const TALLY_ROOTS: Record<string, { type: 'Asset' | 'Liability' | 'Equity' | 'Income' | 'Expense'; bank?: boolean; party?: 'customer' | 'supplier'; skip?: boolean }> = {
  'bank accounts': { type: 'Asset', bank: true }, 'cash-in-hand': { type: 'Asset', bank: true }, 'current assets': { type: 'Asset' }, 'deposits (asset)': { type: 'Asset' },
  'loans & advances (asset)': { type: 'Asset' }, 'fixed assets': { type: 'Asset' }, investments: { type: 'Asset' }, 'misc. expenses (asset)': { type: 'Asset' },
  'stock-in-hand': { type: 'Asset', skip: true }, 'sundry debtors': { type: 'Asset', party: 'customer' },
  'capital account': { type: 'Equity' }, 'reserves & surplus': { type: 'Equity' },
  'current liabilities': { type: 'Liability' }, 'duties & taxes': { type: 'Liability' }, provisions: { type: 'Liability' }, 'loans (liability)': { type: 'Liability' },
  'bank od a/c': { type: 'Liability' }, 'bank occ a/c': { type: 'Liability' }, 'secured loans': { type: 'Liability' }, 'unsecured loans': { type: 'Liability' },
  'suspense a/c': { type: 'Liability' }, 'branch / divisions': { type: 'Liability' }, 'sundry creditors': { type: 'Liability', party: 'supplier' },
  'sales accounts': { type: 'Income' }, 'direct incomes': { type: 'Income' }, 'indirect incomes': { type: 'Income' },
  'purchase accounts': { type: 'Expense' }, 'direct expenses': { type: 'Expense' }, 'indirect expenses': { type: 'Expense' },
}

export interface TallyBill { ref: string; date: string; amount: number; days?: number }
export interface TallyLedger {
  name: string; parent: string; root: string; opening: number; bills: TallyBill[]
  phone: string; email: string; contact: string; address: string[]; state: string; trn: string; creditDays?: number; creditLimit?: number
}
export interface TallyLot { godown: string; batch: string; qty: number; value: number; expiry: string; mfg: string }
export interface TallyItem { name: string; alias: string; group: string; category: string; unit: string; cost: number; price: number; hs: string; batchwise: boolean; lots: TallyLot[] }
export interface TallyFile { company: string; ledgers: TallyLedger[]; items: TallyItem[]; godowns: string[]; units: string[]; vouchers: number }

export function readTally(xml: string): TallyFile {
  if (!/<ENVELOPE|<TALLYMESSAGE|<LEDGER|<STOCKITEM/i.test(xml)) throw new Error('This does not look like a Tally XML export. In Tally choose Export › Masters, format XML.')
  const root = parseXml(xml)
  const parentOf = new Map(findAll(root, 'GROUP').map(g => [names(g).name.toLowerCase(), txt(g, 'PARENT')]))
  /** A user group chains up to a reserved group: Retail Debtors › Sundry Debtors. */
  const rootGroup = (p: string) => {
    let g = p
    for (let i = 0; i < 25 && g; i++) {
      const k = g.toLowerCase()
      if (TALLY_ROOTS[k]) return k
      const up = parentOf.get(k); if (!up || up.toLowerCase() === 'primary') break; g = up
    }
    return ''
  }
  const days = (s: string) => { const n = num(s); return /day/i.test(s) || /^\d+$/.test(s.trim()) ? n : undefined }
  const ledgers: TallyLedger[] = findAll(root, 'LEDGER').map(l => {
    const { name } = names(l), parent = txt(l, 'PARENT')
    const address = kids(kid(l, 'ADDRESS.LIST'), 'ADDRESS').map(a => a.text).filter(Boolean)
    const mail = kid(l, 'LEDMAILINGDETAILS.LIST')
    const mailAddr = kids(kid(mail, 'ADDRESS.LIST'), 'ADDRESS').map(a => a.text).filter(Boolean)
    const trn = txt(l, 'VATTINNUMBER', 'TRNNUMBER', 'VATREGISTRATIONNUMBER', 'TAXREGISTRATIONNUMBER', 'PARTYGSTIN').replace(/[\s-]/g, '')
    return {
      name, parent, root: rootGroup(parent), opening: num(txt(l, 'OPENINGBALANCE')),
      bills: kids(l, 'BILLALLOCATIONS.LIST').map(b => ({ ref: txt(b, 'NAME'), date: tallyDate(txt(b, 'BILLDATE')), amount: num(txt(b, 'OPENINGBALANCE')), days: days(txt(b, 'BILLCREDITPERIOD')) })).filter(b => b.amount),
      phone: txt(l, 'LEDGERMOBILE', 'LEDGERPHONE'), email: txt(l, 'EMAIL'), contact: txt(l, 'LEDGERCONTACT'),
      address: address.length ? address : mailAddr, state: txt(mail, 'STATE') || txt(l, 'LEDSTATENAME', 'STATENAME'),
      trn: /^1\d{14}$/.test(trn) ? trn : '', creditDays: days(txt(l, 'BILLCREDITPERIOD')), creditLimit: Math.abs(num(txt(l, 'CREDITLIMIT'))) || undefined,
    }
  }).filter(l => l.name)
  const stockParent = new Map(findAll(root, 'STOCKGROUP').map(g => [names(g).name, txt(g, 'PARENT')]))
  const topOf = (g: string) => { let x = g; for (let i = 0; i < 20; i++) { const up = stockParent.get(x); if (!up || up === 'Primary') return x; x = up } return x }
  const godowns = new Set(findAll(root, 'GODOWN').map(g => names(g).name).filter(Boolean))
  const items: TallyItem[] = findAll(root, 'STOCKITEM').map(s => {
    const { name, aliases } = names(s), unit = txt(s, 'BASEUNITS'), group = txt(s, 'PARENT')
    const rate = (list: string) => { const r = kids(s, list).map(x => txt(x, 'RATE')).filter(Boolean).at(-1); return r ? num(r) : 0 }
    let lots: TallyLot[] = kids(s, 'BATCHALLOCATIONS.LIST').map(b => ({ godown: txt(b, 'GODOWNNAME') || 'Main Location', batch: txt(b, 'BATCHNAME'), qty: num(txt(b, 'OPENINGBALANCE')),
      value: Math.abs(num(txt(b, 'OPENINGVALUE'))), expiry: tallyDate(txt(b, 'EXPIRYPERIOD')), mfg: tallyDate(txt(b, 'MFDON')) })).filter(b => b.qty)
    if (!lots.length && num(txt(s, 'OPENINGBALANCE'))) lots = [{ godown: 'Main Location', batch: '', qty: num(txt(s, 'OPENINGBALANCE')), value: Math.abs(num(txt(s, 'OPENINGVALUE'))), expiry: '', mfg: '' }]
    lots.forEach(b => { godowns.add(b.godown); if (b.batch === 'Primary Batch') b.batch = '' })
    const real = group && group !== 'Primary' ? group : ''
    return { name, alias: aliases[0] ?? txt(s, 'PARTNO'), group: real, category: txt(s, 'CATEGORY') || (real ? topOf(real) : ''), unit,
      cost: rate('STANDARDCOSTLIST.LIST'), price: rate('STANDARDPRICELIST.LIST'), hs: txt(s, 'HSNCODE') || txt(kid(s, 'GSTDETAILS.LIST'), 'HSNCODE'),
      batchwise: /^yes$/i.test(txt(s, 'ISBATCHWISEON')), lots }
  }).filter(i => i.name)
  const units = [...new Set(findAll(root, 'UNIT').map(u => names(u).name).concat(items.map(i => i.unit)).filter(Boolean))]
  return { company: findAll(root, 'SVCURRENTCOMPANY')[0]?.text ?? '', ledgers, items, godowns: [...godowns], units, vouchers: findAll(root, 'VOUCHER').length }
}

/** Tally unit names to our unit codes. */
export const TALLY_UNITS: Record<string, string> = {
  nos: 'PCS', no: 'PCS', pcs: 'PCS', pc: 'PCS', piece: 'PCS', pieces: 'PCS', box: 'BOX', boxes: 'BOX', ctn: 'CTN', carton: 'CTN', cartons: 'CTN',
  pkt: 'PKT', packet: 'PKT', set: 'SET', sets: 'SET', roll: 'ROLL', rolls: 'ROLL', mtr: 'MTR', mtrs: 'MTR', m: 'MTR', metre: 'MTR', meter: 'MTR',
  kg: 'KG', kgs: 'KG', ltr: 'LTR', ltrs: 'LTR', l: 'LTR', litre: 'LTR', liter: 'LTR', len: 'LEN', length: 'LEN',
}

/*
 * 21 Dec (stationery checklist 10.5 and 10.6): past sales from Tally, so a customer's old rates show in PROfix from the
 * first day. Read from a Day Book export (Gateway of Tally › Display › Day Book, Alt+E, XML): every Sales voucher that
 * is not cancelled or optional, with its party and its stock lines. Sales orders, credit notes and returns are left out.
 */
export interface TallySaleLine { item: string; qty: number; unit: string; rate: number; amount: number; discount: number }
export interface TallySale { date: string; voucherNo: string; voucherType: string; party: string; lines: TallySaleLine[] }
export interface TallySalesFile { company: string; sales: TallySale[]; skipped: { cancelled: number; otherTypes: number; noLines: number } }

export function readTallySales(xml: string): TallySalesFile {
  if (!/<VOUCHER/i.test(xml)) throw new Error('This file has no vouchers. In Tally open Display › Day Book for the period, press Alt+E (Export), choose XML and export.')
  const root = parseXml(xml)
  const skipped = { cancelled: 0, otherTypes: 0, noLines: 0 }
  const sales: TallySale[] = []
  for (const v of findAll(root, 'VOUCHER')) {
    const type = txt(v, 'VOUCHERTYPENAME') || v.attrs.VCHTYPE || ''
    if (!/sales/i.test(type) || /order|return|credit|quotation|delivery/i.test(type)) { skipped.otherTypes++; continue }
    if (/^yes$/i.test(txt(v, 'ISCANCELLED')) || /^yes$/i.test(txt(v, 'ISOPTIONAL')) || /^yes$/i.test(txt(v, 'ISDELETED'))) { skipped.cancelled++; continue }
    const entries = [...kids(v, 'ALLINVENTORYENTRIES.LIST'), ...kids(v, 'INVENTORYENTRIES.LIST')]
    const lines: TallySaleLine[] = entries.map(e => {
      const qtyText = txt(e, 'BILLEDQTY', 'ACTUALQTY')
      const qty = Math.abs(num(qtyText)), amount = Math.abs(num(txt(e, 'AMOUNT')))
      const rateText = txt(e, 'RATE')
      const rate = rateText ? Math.abs(num(rateText)) : qty ? amount / qty : 0
      const unit = (qtyText.replace(/[-\d.,\s]+/, ' ').trim().split(/\s+/)[0] ?? '') || (rateText.split('/')[1] ?? '').trim()
      return { item: txt(e, 'STOCKITEMNAME'), qty, unit, rate, amount, discount: Math.abs(num(txt(e, 'DISCOUNT'))) }
    }).filter(l => l.item && l.qty > 0)
    if (!lines.length) { skipped.noLines++; continue }
    sales.push({ date: tallyDate(txt(v, 'DATE')), voucherNo: txt(v, 'VOUCHERNUMBER') || v.attrs.VCHKEY || '', voucherType: type, party: txt(v, 'PARTYLEDGERNAME', 'PARTYNAME'), lines })
  }
  return { company: findAll(root, 'SVCURRENTCOMPANY')[0]?.text ?? '', sales, skipped }
}
