/*
 * Reading a Tally export (Tally.ERP 9 and TallyPrime): Gateway of Tally › Export › Masters, format XML, "All masters".
 * Ported from the PROfixs prototype (src/lib/tally.ts) for the server. The file holds groups, ledgers with their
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
export const txt = (n: XNode | undefined, ...tags: string[]) => { for (const t of tags) { const v = kid(n, t)?.text; if (v && !/^\W*Not Applicable$/.test(v)) return v } return '' }
export function findAll(n: XNode, tag: string, out: XNode[] = []) { for (const k of n.kids) { if (k.tag === tag) out.push(k); else findAll(k, tag, out) } return out }
export function names(n: XNode) {
  const list = kids(kid(kid(n, 'LANGUAGENAME.LIST'), 'NAME.LIST'), 'NAME').map(x => x.text).filter(Boolean)
  const name = n.attrs.NAME || list[0] || txt(n, 'NAME')
  return { name, aliases: list.filter(x => x !== name) }
}
/** "100 Nos", "-1,250.00", "12.50/Nos" → the number. */
const num = (s: string) => { const m = s.replace(/,/g, '').match(/-?\d+(\.\d+)?/); return m ? Number(m[0]) : 0 }
/**
 * A Tally amount with its sign. A balance kept in a foreign currency reads "-$1000.00 @ AED 3.6725/$ = -AED 3672.50": the
 * books hold what is after the = sign, in the base currency. The sign can stand before the currency ("-AED 3672.50").
 */
export const money = (s: string) => {
  const part = s.includes('=') ? s.slice(s.lastIndexOf('=') + 1) : s
  const m = part.replace(/,/g, '').match(/\d+(\.\d+)?|\.\d+/)
  if (!m) return 0
  const before = part.slice(0, part.search(/[\d.]*\d/))
  return /-/.test(before) || /\(-\)/.test(part) ? -Number(m[0]) : Number(m[0])
}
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
  /** Tally's own id, which stays when the ledger is renamed */ guid: string; name: string; parent: string; root: string; opening: number; /** the part of the balance no bill explains (Tally: On Account), already among the bills */ onAccount: number; bills: TallyBill[]
  phone: string; email: string; contact: string; address: string[]; state: string; trn: string; creditDays?: number; creditLimit?: number
}
export interface TallyLot { godown: string; batch: string; qty: number; value: number; expiry: string; mfg: string }
/** A unit besides the stock unit: one of it holds `factor` stock units. */
export interface TallyPack { unit: string; factor: number }
export interface TallyItem { guid: string; packs: TallyPack[]; /** lots Tally shows below zero: [godown, quantity, value] */ negative: TallyLot[]; name: string; alias: string; group: string; category: string; unit: string; cost: number; price: number; hs: string; batchwise: boolean; lots: TallyLot[] }
/** The ledger groups a company made itself: each goes under its parent, which is another of them or one of Tally's own. */
export interface TallyGroup { name: string; parent: string; root: string }
export interface TallyUnit { name: string; decimals: number }
export interface TallyFile { company: string; groups: TallyGroup[]; ledgers: TallyLedger[]; items: TallyItem[]; godowns: string[]; units: TallyUnit[]; vouchers: number }

/** The TRN wherever this Tally version keeps it: a 15-digit number in a tag about VAT, tax or registration. */
function anyTrn(n: XNode): string {
  for (const k of n.kids) {
    if (/VAT|TAX|TRN|TIN|REG/.test(k.tag) && /^1[\d\s-]{14,20}$/.test(k.text)) return k.text
    const in1 = anyTrn(k); if (in1) return in1
  }
  return ''
}

export function readTally(xml: string): TallyFile {
  if (!/<ENVELOPE|<TALLYMESSAGE|<LEDGER|<STOCKITEM/i.test(xml)) throw new Error('This does not look like a Tally XML export. In Tally choose Export › Masters, format XML.')
  return readTallyTree(parseXml(xml))
}
/** The same for an answer already taken apart (the live link puts the balances of a date into it first: tallyOpening.ts). */
export function readTallyTree(root: XNode): TallyFile {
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
    const trn = [txt(l, 'VATTINNUMBER', 'TRNNUMBER', 'VATREGISTRATIONNUMBER', 'TAXREGISTRATIONNUMBER', 'PARTYGSTIN'), anyTrn(l)].map(x => x.replace(/[\s-]/g, '')).find(x => /^1\d{14}$/.test(x)) ?? ''
    const openingText = txt(l, 'OPENINGBALANCE'), opening = money(openingText)
    const bills: TallyBill[] = kids(l, 'BILLALLOCATIONS.LIST').map(b => ({ ref: txt(b, 'NAME'), date: tallyDate(txt(b, 'BILLDATE')), amount: money(txt(b, 'OPENINGBALANCE')), days: days(txt(b, 'BILLCREDITPERIOD')) })).filter(b => b.amount)
    // the bills of a party may not add up to its balance (money taken on account): the rest comes too, or the party's balance would be wrong
    const onAccount = bills.length && openingText ? Math.round((opening - bills.reduce((t, b) => t + b.amount, 0)) * 100) / 100 : 0
    if (onAccount) bills.push({ ref: 'On account', date: '', amount: onAccount })
    return {
      guid: txt(l, 'GUID'), name, parent, root: rootGroup(parent), opening, onAccount, bills,
      phone: txt(l, 'LEDGERMOBILE', 'LEDGERPHONE'), email: txt(l, 'EMAIL'), contact: txt(l, 'LEDGERCONTACT'),
      address: address.length ? address : mailAddr, state: txt(mail, 'STATE') || txt(l, 'LEDSTATENAME', 'STATENAME'),
      trn, creditDays: days(txt(l, 'BILLCREDITPERIOD')), creditLimit: Math.abs(money(txt(l, 'CREDITLIMIT'))) || undefined,
    }
  }).filter(l => l.name)
  const stockParent = new Map(findAll(root, 'STOCKGROUP').map(g => [names(g).name, txt(g, 'PARENT')]))
  const topOf = (g: string) => { let x = g; for (let i = 0; i < 20; i++) { const up = stockParent.get(x); if (!up || up === 'Primary') return x; x = up } return x }
  const godowns = new Set(findAll(root, 'GODOWN').map(g => names(g).name).filter(Boolean))
  // units: a compound unit (Box of 12 Nos) is counted here in its smaller unit, with the bigger one as a pack
  const unitNodes = new Map(findAll(root, 'UNIT').map(u => [names(u).name, u]))
  const compound = new Map<string, { first: string; second: string; factor: number }>()
  for (const [name, u] of unitNodes) {
    const factor = Math.abs(num(txt(u, 'CONVERSION'))), first = txt(u, 'BASEUNITS'), second = txt(u, 'ADDITIONALUNITS')
    if (/^no$/i.test(txt(u, 'ISSIMPLEUNIT')) && first && second && factor > 0) compound.set(name, { first, second, factor })
  }
  const stockUnit = (u: string) => compound.get(u)?.second ?? u
  const items: TallyItem[] = findAll(root, 'STOCKITEM').map(s => {
    const { name, aliases } = names(s), base = txt(s, 'BASEUNITS'), group = txt(s, 'PARENT')
    const cu = compound.get(base), unit = stockUnit(base)
    /** " 10-6 Box" or " 10 Box 6 Nos" of a Box of 12 Nos: 126. */
    const qtyOf = (t: string) => {
      const first = t.split('=')[0]!
      if (!cu) return num(first)
      const m = first.replace(/,/g, '').match(/(-?)\s*(\d+(?:\.\d+)?)(?:\D+(\d+(?:\.\d+)?))?/)
      if (!m) return 0
      const q = Math.round((Number(m[2]) * cu.factor + Number(m[3] ?? 0)) * 10000) / 10000
      return m[1] ? -q : q
    }
    const rate = (list: string) => {
      const r = kids(s, list).map(x => txt(x, 'RATE')).filter(Boolean).at(-1)
      if (!r) return 0
      const per = (r.split('/').at(-1) ?? '').trim()
      return Math.abs(money(r.split('/')[0]!)) / (cu && per !== cu.second ? cu.factor : 1)
    }
    const all: TallyLot[] = kids(s, 'BATCHALLOCATIONS.LIST').map(b => ({ godown: txt(b, 'GODOWNNAME') || 'Main Location', batch: txt(b, 'BATCHNAME'), qty: qtyOf(txt(b, 'OPENINGBALANCE')),
      value: Math.abs(money(txt(b, 'OPENINGVALUE'))), expiry: tallyDate(txt(b, 'EXPIRYPERIOD')), mfg: tallyDate(txt(b, 'MFDON')) })).filter(b => b.qty)
    if (!all.length && qtyOf(txt(s, 'OPENINGBALANCE'))) all.push({ godown: 'Main Location', batch: '', qty: qtyOf(txt(s, 'OPENINGBALANCE')), value: Math.abs(money(txt(s, 'OPENINGVALUE'))), expiry: '', mfg: '' })
    all.forEach(b => { if (b.batch === 'Primary Batch') b.batch = ''; if (b.mfg && b.expiry && b.expiry <= b.mfg) b.mfg = '' })
    const lots = all.filter(b => b.qty > 0), negative = all.filter(b => b.qty < 0)
    lots.forEach(b => godowns.add(b.godown))
    const packs: TallyPack[] = cu ? [{ unit: cu.first, factor: cu.factor }] : []
    // an alternate unit, "1 Box = 12 Nos": Tally keeps the two numbers apart; the pack is the bigger of the two
    const alt = txt(s, 'ADDITIONALUNITS'), n1 = Math.abs(num(txt(s, 'CONVERSION'))), n2 = Math.abs(num(txt(s, 'DENOMINATOR'))) || 1
    if (alt && n1 && stockUnit(alt) !== unit && !packs.some(x => x.unit === alt)) packs.push({ unit: stockUnit(alt), factor: Math.round(Math.max(n1, n2) / Math.min(n1, n2) * 1e6) / 1e6 })
    const real = group && group !== 'Primary' ? group : ''
    return { guid: txt(s, 'GUID'), name, alias: aliases[0] ?? txt(s, 'PARTNO'), group: real, category: txt(s, 'CATEGORY') || (real ? topOf(real) : ''), unit, packs, negative,
      cost: rate('STANDARDCOSTLIST.LIST'), price: rate('STANDARDPRICELIST.LIST'), hs: txt(s, 'HSNCODE') || txt(kid(s, 'GSTDETAILS.LIST'), 'HSNCODE'),
      batchwise: /^yes$/i.test(txt(s, 'ISBATCHWISEON')), lots }
  }).filter(i => i.name)
  const simple = [...unitNodes.keys()].filter(u => !compound.has(u))
  const places = (n: number) => Math.min(4, (String(n).split('.')[1] ?? '').length)
  const units: TallyUnit[] = [...new Set([...simple, ...items.flatMap(i => [i.unit, ...i.packs.map(k => k.unit)])].filter(Boolean))].map(u => ({ name: u,
    // as many decimals as Tally gives the unit, or as its opening stock uses
    decimals: Math.min(4, Math.max(num(txt(unitNodes.get(u), 'DECIMALPLACES')), ...items.filter(i => i.unit === u).flatMap(i => i.lots.map(l => places(l.qty))), 0)) }))
  const groups: TallyGroup[] = findAll(root, 'GROUP').map(g => ({ name: names(g).name, parent: txt(g, 'PARENT'), root: rootGroup(names(g).name) })).filter(g => g.name && g.root && !TALLY_ROOTS[g.name.toLowerCase()])
  return { company: findAll(root, 'SVCURRENTCOMPANY')[0]?.text ?? '', groups, ledgers, items, godowns: [...godowns], units, vouchers: findAll(root, 'VOUCHER').length }
}

/** Tally unit names to our unit codes. */
export const TALLY_UNITS: Record<string, string> = {
  nos: 'PCS', no: 'PCS', pcs: 'PCS', pc: 'PCS', piece: 'PCS', pieces: 'PCS', box: 'BOX', boxes: 'BOX', ctn: 'CTN', carton: 'CTN', cartons: 'CTN',
  pkt: 'PKT', packet: 'PKT', set: 'SET', sets: 'SET', roll: 'ROLL', rolls: 'ROLL', mtr: 'MTR', mtrs: 'MTR', m: 'MTR', metre: 'MTR', meter: 'MTR',
  kg: 'KG', kgs: 'KG', ltr: 'LTR', ltrs: 'LTR', l: 'LTR', litre: 'LTR', liter: 'LTR', len: 'LEN', length: 'LEN',
}

/*
 * 21 Dec (stationery checklist 10.5 and 10.6): past sales from Tally, so a customer's old rates show in PROfixs from the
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
