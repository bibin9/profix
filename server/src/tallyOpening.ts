import { parseXml, readTallyTree, findAll, names, tallyDate, txt, type TallyFile, type TallyItem, type TallyLot, type XNode } from './tally.js'
import { addDay, esc, ymd, type OpenCompany } from './tallyLink.js'

/*
 * The balances of a Tally company on one day, asked through the live link (2 Jan 2027, the owner: "yes pls" to bringing the opening
 * bills and balances in at the first connect). Exported to a file by hand, Tally writes its closing balances as opening ones; asked
 * by XML it does not, so they are asked for in four questions and put into the masters where the file would have them. From there
 * it is the same file: the same reader, the same plan and the same posting (routes/imports.ts).
 *   ledgers  the closing balance of each ledger on the day
 *   bills    every bill still open on the day
 *   items    the closing quantity and value of each item on the day
 *   batches  each item's stock by godown and batch
 * Tally may answer the last one with the stock of now instead of that day. An item whose godowns do not add up to its closing
 * quantity is asked again by itself with Tally's Stock Query, which keeps to the day.
 */
export const OPENING_PARTS = ['ledgers', 'bills', 'items', 'batches'] as const
export type OpeningPart = typeof OPENING_PARTS[number]
/** A question still to be asked; `item` for one item's Stock Query. */
export interface Ask { part: string; item?: string }

/** The first day of the financial year a day falls in: Tally counts income and expenses from there. */
export function yearStart(c: OpenCompany | undefined, on: string): string {
  const md = (c?.year || c?.books || '').slice(5) || '01-01'
  const y = Number(on.slice(0, 4)), from = `${y}-${md}` <= on ? `${y}-${md}` : `${y - 1}-${md}`
  return c?.books && c.books > from && c.books <= on ? c.books : from
}

const stat = (company: string, from: string, to: string, more = '') => `<STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY>`
  + `<SVFROMDATE TYPE="Date">${ymd(from)}</SVFROMDATE><SVTODATE TYPE="Date">${ymd(to)}</SVTODATE>${more}</STATICVARIABLES>`
const collection = (id: string, vars: string, tdl: string) => `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>${id}</ID></HEADER><BODY><DESC>${vars}<TDL><TDLMESSAGE>${tdl}</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>`
/** The day Tally really used comes back on each row: in Educational mode it ignores most days without saying so. */
const DAY = '<COMPUTE>PfxTo : ##SVToDate</COMPUTE>'
const SIMPLE: Record<'ledgers' | 'bills' | 'items', [string, string, string]> = {
  ledgers: ['PROfixs Ledgers', 'Ledger', 'Name,GUID,Parent,OpeningBalance,ClosingBalance'],
  bills: ['PROfixs Bills', 'Bill', 'Name,Parent,BillDate,BillCreditPeriod,ClosingBalance'],
  items: ['PROfixs Items', 'StockItem', 'Name,GUID,ClosingBalance,ClosingValue'],
}
export function askOpening(company: string, ask: Ask, from: string, on: string): string {
  const vars = stat(company, from, on)
  // one item's stock by godown and batch: Tally's own Stock Query report
  if (ask.item !== undefined) return `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Data</TYPE><ID>Stock Query</ID></HEADER><BODY><DESC>${stat(company, from, on, `<STOCKITEMNAME>${esc(ask.item)}</STOCKITEMNAME>`)}</DESC></BODY></ENVELOPE>`
  // batches belong to an item: asked for alone Tally answers with none, so every item is walked
  if (ask.part === 'batches') return collection('PROfixs Stock', vars, '<COLLECTION NAME="PROfixs Stock Items" ISMODIFY="No"><TYPE>StockItem</TYPE><NATIVEMETHOD>Name</NATIVEMETHOD></COLLECTION>'
    + `<COLLECTION NAME="PROfixs Stock Batches" ISMODIFY="No"><TYPE>Batch</TYPE><CHILDOF>$Name</CHILDOF>${['Name', 'Parent', 'GodownName', 'ClosingBalance', 'ClosingValue', 'MfdOn', 'ExpiryPeriod'].map(m => `<NATIVEMETHOD>${m}</NATIVEMETHOD>`).join('')}</COLLECTION>`
    + `<COLLECTION NAME="PROfixs Stock" ISMODIFY="No"><SOURCECOLLECTION>PROfixs Stock Items</SOURCECOLLECTION><WALK>PROfixs Stock Batches</WALK>${[['PfxItem', '$Parent'], ['PfxGodown', '$GodownName'], ['PfxBatch', '$Name'], ['PfxQty', '$ClosingBalance'], ['PfxValue', '$ClosingValue'], ['PfxMfd', '$MfdOn'], ['PfxExpiry', '$ExpiryPeriod']].map(([a, b]) => `<COMPUTE>${a!} : ${b!}</COMPUTE>`).join('')}</COLLECTION>`)
  const [id, type, fetch] = SIMPLE[ask.part as 'ledgers' | 'bills' | 'items']
  return collection(id, vars, `<COLLECTION NAME="${id}" ISMODIFY="No"><TYPE>${type}</TYPE><FETCH>${fetch}</FETCH>${DAY}</COLLECTION>`)
}

/** The day an answer is really for, when it is not the day asked. */
export function otherDay(xml: string, on: string): string {
  const said = tallyDate(/<PFXTO[^>]*>([^<]+)</i.exec(xml)?.[1] ?? '')
  return said && said !== on ? said : ''
}

const lc = (s: string) => s.trim().toLowerCase()
const mk = (tag: string, text = '', kids: XNode[] = []): XNode => ({ tag, attrs: {}, kids, text })
const r2 = (n: number) => Math.round(n * 100) / 100
/** Rows by Tally's id, and by name for one that came without. */
const index = (rows: XNode[]) => { const m = new Map<string, XNode>(); for (const r of rows) { const g = txt(r, 'GUID'); if (g) m.set(g, r); m.set(lc(names(r).name), r) } return (n: XNode) => m.get(txt(n, 'GUID')) ?? m.get(lc(names(n).name)) }
const replace = (n: XNode, drop: string[], add: XNode[]) => { n.kids = [...n.kids.filter(k => !drop.includes(k.tag)), ...add] }
const qty = (lots: TallyLot[]) => lots.reduce((t, l) => t + l.qty, 0)
const same = (a: number, b: number) => Math.abs(a - b) < 0.00005

interface Row { godown: string; batch: string; qty: string; value: string; mfg: string; expiry: string }
const lotNode = (r: Row) => mk('BATCHALLOCATIONS.LIST', '', [mk('GODOWNNAME', r.godown), mk('BATCHNAME', r.batch), mk('OPENINGBALANCE', r.qty), mk('OPENINGVALUE', r.value), mk('MFDON', r.mfg), mk('EXPIRYPERIOD', r.expiry)])
/** Stock Query lists a godown, a batch and a quantity, one after the other, with nothing around the three. */
function stockQuery(xml: string): Row[] {
  const out: Row[] = []
  const walk = (n: XNode) => { for (const k of n.kids) {
    if (k.tag === 'STQGODOWNNAME') out.push({ godown: k.text, batch: '', qty: '', value: '', mfg: '', expiry: '' })
    else if (k.tag === 'STQBATCHNAME' && out.length) out.at(-1)!.batch = k.text
    else if (k.tag === 'STQGODOWNQTY' && out.length) out.at(-1)!.qty = k.text
    else walk(k)
  } }
  walk(parseXml(xml))
  return out
}

/** The item's value over its lots, where Tally gave none for them or they do not add up to it. */
function spread(it: TallyItem, value: number) {
  const all = [...it.lots, ...it.negative], sum = r2(it.lots.reduce((t, l) => t + l.value, 0) - it.negative.reduce((t, l) => t + l.value, 0))
  if (Math.abs(sum - value) < 0.015 || !all.length) return
  const total = qty(all)
  if (!total) return
  let left = value
  all.forEach((l, i) => { const v = i === all.length - 1 ? r2(left) : r2(value * l.qty / total); left -= v; l.value = Math.abs(v) })
}

/**
 * The masters with the balances of the day in them. `asks` names the items whose godowns are still unknown: they are asked one by
 * one and this runs again with the answers in `places`.
 */
export function composeOpening(masters: string, parts: Record<OpeningPart, string>, places: Map<string, string>, on: string): { file: TallyFile; asks: string[]; notes: string[] } {
  const root = parseXml(masters), notes: string[] = []
  // ledgers, each with the bills still open
  const closing = index(findAll(parseXml(parts.ledgers), 'LEDGER'))
  const bills = new Map<string, XNode[]>()
  for (const b of findAll(parseXml(parts.bills), 'BILL')) {
    const date = tallyDate(txt(b, 'BILLDATE')), amount = txt(b, 'CLOSINGBALANCE')
    if (!amount || date > on) continue
    // the credit period is a number of days, or the due date itself
    const due = tallyDate(txt(b, 'BILLCREDITPERIOD'))
    const days = due && date ? `${Math.max(0, Math.round((Date.parse(due) - Date.parse(date)) / 86400_000))} Days` : txt(b, 'BILLCREDITPERIOD')
    const k = lc(txt(b, 'PARENT'))
    bills.set(k, [...(bills.get(k) ?? []), mk('BILLALLOCATIONS.LIST', '', [mk('NAME', names(b).name), mk('BILLDATE', date), mk('BILLCREDITPERIOD', days), mk('OPENINGBALANCE', amount)])])
  }
  for (const l of findAll(root, 'LEDGER')) {
    const name = lc(names(l).name), row = closing(l)
    // the closing balance of Profit & Loss already holds this year's income and expenses, which come in on their own ledgers
    const amount = row ? txt(row, name === 'profit & loss a/c' ? 'OPENINGBALANCE' : 'CLOSINGBALANCE') : ''
    replace(l, ['OPENINGBALANCE', 'BILLALLOCATIONS.LIST'], [mk('OPENINGBALANCE', amount || '0'), ...(bills.get(name) ?? [])])
  }
  // items: first the whole of each, to hold the godowns against
  const held = index(findAll(parseXml(parts.items), 'STOCKITEM')), nodes = findAll(root, 'STOCKITEM')
  const dates = new Map<string, { mfg: string; expiry: string }>(), was = new Set<string>()
  for (const s of nodes) {
    const row = held(s), name = lc(names(s).name)
    for (const b of s.kids) if (b.tag === 'BATCHALLOCATIONS.LIST') { was.add(txt(b, 'GODOWNNAME')); dates.set(`${name}|${lc(txt(b, 'BATCHNAME'))}`, { mfg: txt(b, 'MFDON'), expiry: txt(b, 'EXPIRYPERIOD') }) }
    replace(s, ['OPENINGBALANCE', 'OPENINGVALUE', 'BATCHALLOCATIONS.LIST'], row ? [mk('OPENINGBALANCE', txt(row, 'CLOSINGBALANCE')), mk('OPENINGVALUE', txt(row, 'CLOSINGVALUE'))] : [])
  }
  const whole = new Map(readTallyTree(root).items.map(i => [lc(i.name), i]))
  const rows = new Map<string, Row[]>()
  const add = (item: string, r: Row) => { const k = lc(item); rows.set(k, [...(rows.get(k) ?? []), r]) }
  for (const b of findAll(parseXml(parts.batches), 'BATCH')) {
    const item = txt(b, 'PFXITEM'), batch = txt(b, 'PFXBATCH')
    if (!item || !txt(b, 'PFXGODOWN')) continue
    was.add(txt(b, 'PFXGODOWN'))
    const old = dates.get(`${lc(item)}|${lc(batch)}`), r = { godown: txt(b, 'PFXGODOWN'), batch, qty: txt(b, 'PFXQTY'), value: txt(b, 'PFXVALUE'), mfg: txt(b, 'PFXMFD') || old?.mfg || '', expiry: txt(b, 'PFXEXPIRY') || old?.expiry || '' }
    add(item, r); dates.set(`${lc(item)}|${lc(batch)}`, r)
  }
  const put = (from: Map<string, Row[]>) => { for (const s of nodes) { const r = from.get(lc(names(s).name)); if (r) replace(s, ['BATCHALLOCATIONS.LIST'], r.map(lotNode)) } return new Map(readTallyTree(root).items.map(i => [lc(i.name), i])) }
  const first = put(rows)
  const asked = new Map([...places].map(([item, xml]) => [lc(item), stockQuery(xml).map(r => ({ ...r, ...(({ mfg, expiry }) => ({ mfg, expiry }))(dates.get(`${lc(item)}|${lc(r.batch)}`) ?? { mfg: '', expiry: '' }) }))]))
  const second = asked.size ? put(asked) : first
  const file = readTallyTree(root), stores = [...new Set([...findAll(root, 'GODOWN').map(g => names(g).name), ...was].filter(Boolean))], asks: string[] = []
  const used = new Set<string>()
  file.items = file.items.map(shown => {
    const k = lc(shown.name), all = whole.get(k)!, want = qty([...all.lots, ...all.negative]), worth = all.lots[0]?.value ?? -(all.negative[0]?.value ?? 0)
    // an answer that names no godown for the item is no answer
    const none = !all.lots.length && !all.negative.length
    const fits = [rows.has(k) && first.get(k), asked.get(k)?.length && second.get(k)].find(i => i && same(qty([...i.lots, ...i.negative]), want)) || (none ? all : null)
    let it = fits ? { ...shown, lots: fits.lots, negative: fits.negative } : { ...shown, lots: all.lots, negative: all.negative }
    if (!fits) {
      // one store and no batches: there is only one place it can be
      if (stores.length === 1) it = { ...it, lots: it.lots.map(l => ({ ...l, godown: stores[0]! })), negative: it.negative.map(l => ({ ...l, godown: stores[0]! })) }
      if (stores.length > 1 || it.batchwise) { if (!places.has(shown.name)) asks.push(shown.name); else notes.push(`${shown.name}: Tally did not say which godown or batch its stock is in, so all of it comes in under ${it.lots[0]?.godown ?? 'Main Location'}. Move it here if that is wrong.`) }
    }
    spread(it, worth)
    for (const l of it.lots) used.add(l.godown)
    return it
  })
  file.godowns = [...new Set([...stores, ...used])]
  return { file, asks, notes }
}
/** Balances are as they stand at the end of the day before the first day in PROfixs. */
export const asOn = (start: string) => addDay(start, -1)
