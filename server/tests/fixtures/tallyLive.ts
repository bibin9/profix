import { findAll, names, parseXml, txt, type XNode } from '../../src/tally.js'

/* A stand-in for what Tally answers live, made from a file export with closing balances: the masters as the live link gets them (with
   the balances of the beginning of the books, which must not be used) and the four answers the opening balances are asked for with. */
const e = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
const wrap = (x: string) => `<ENVELOPE><HEADER><VERSION>1</VERSION><STATUS>1</STATUS></HEADER><BODY><DATA><COLLECTION>${x}</COLLECTION></DATA></BODY></ENVELOPE>`
const el = (t: string, v: string) => (v ? `<${t} TYPE="x">${e(v)}</${t}>` : '')
const write = (n: XNode): string => `<${n.tag}${Object.entries(n.attrs).map(([k, v]) => ` ${k}="${e(v)}"`).join('')}>${e(n.text)}${n.kids.map(write).join('')}</${n.tag}>`

export function tallyLive(file: string, on: string, opts: { now?: (item: string, q: string) => string; batches?: boolean } = {}) {
  const root = parseXml(file), day = el('PFXTO', on.replace(/-/g, ''))
  const ledgers = findAll(root, 'LEDGER'), items = findAll(root, 'STOCKITEM')
  const lots = (i: XNode) => i.kids.filter(k => k.tag === 'BATCHALLOCATIONS.LIST')
  const unit = (q: string) => q.split('=')[0]!.replace(/[-\d.,\s]+/, ' ').trim()
  /** Quantities as Tally adds them up, in units and dozens alike for the compound unit of the test company (Box of 12 Nos). */
  const count = (q: string) => { const m = q.split('=')[0]!.replace(/,/g, '').match(/(-?)\s*(\d+(?:\.\d+)?)(?:-(\d+))?/)!; return (m[1] ? -1 : 1) * (m[3] ? Number(m[2]) + Number(m[3]) / 12 : Number(m[2])) }
  const total = (i: XNode) => { const l = lots(i); if (!l.length) return txt(i, 'OPENINGBALANCE'); if (l.length === 1) return txt(l[0], 'OPENINGBALANCE'); return ` ${Math.round(l.reduce((t, b) => t + count(txt(b, 'OPENINGBALANCE')), 0) * 1e4) / 1e4} ${unit(txt(l[0], 'OPENINGBALANCE'))}` }
  const worth = (i: XNode) => { const l = lots(i); return l.length ? String(Math.round(l.reduce((t, b) => t + Number(txt(b, 'OPENINGVALUE').replace(/,/g, '') || 0), 0) * 100) / 100) : txt(i, 'OPENINGVALUE') }
  const answers = {
    ledgers: wrap(ledgers.map(l => `<LEDGER NAME="${e(names(l).name)}">${el('GUID', txt(l, 'GUID'))}${/^profit & loss/i.test(names(l).name) ? el('OPENINGBALANCE', txt(l, 'OPENINGBALANCE')) + el('CLOSINGBALANCE', '999999.00') : el('OPENINGBALANCE', '77.00') + el('CLOSINGBALANCE', txt(l, 'OPENINGBALANCE'))}${day}</LEDGER>`).join('')),
    bills: wrap(ledgers.flatMap(l => l.kids.filter(k => k.tag === 'BILLALLOCATIONS.LIST').map(b => `<BILL NAME="${e(txt(b, 'NAME'))}">${el('PARENT', names(l).name)}${el('BILLDATE', txt(b, 'BILLDATE'))}${el('BILLCREDITPERIOD', txt(b, 'BILLCREDITPERIOD'))}${el('CLOSINGBALANCE', txt(b, 'OPENINGBALANCE'))}${day}</BILL>`)).join('')
      // a bill made after the day, which some answers hold too
      + `<BILL NAME="LATER-1">${el('PARENT', names(ledgers.at(-1)!).name)}${el('BILLDATE', '20991231')}${el('CLOSINGBALANCE', '-5.00')}${day}</BILL>`),
    items: wrap(items.map(i => `<STOCKITEM NAME="${e(names(i).name)}">${el('GUID', txt(i, 'GUID'))}${el('CLOSINGBALANCE', total(i))}${el('CLOSINGVALUE', worth(i))}${day}</STOCKITEM>`).join('')),
    batches: wrap(opts.batches === false ? '' : items.flatMap(i => lots(i).map(b => `<BATCH NAME="${e(txt(b, 'BATCHNAME'))}">${el('PFXITEM', names(i).name)}${el('PFXGODOWN', txt(b, 'GODOWNNAME'))}${el('PFXBATCH', txt(b, 'BATCHNAME'))}${el('PFXQTY', opts.now?.(names(i).name, txt(b, 'OPENINGBALANCE')) ?? txt(b, 'OPENINGBALANCE'))}${el('PFXVALUE', txt(b, 'OPENINGVALUE'))}${el('PFXMFD', txt(b, 'MFDON'))}${el('PFXEXPIRY', txt(b, 'EXPIRYPERIOD'))}</BATCH>`)).join('')),
  }
  /** Tally's Stock Query of one item: no value and no dates. */
  const query = (item: string) => `<ENVELOPE>${items.filter(i => names(i).name === item).flatMap(lots).map(b => `<STQGODOWNNAME>${e(txt(b, 'GODOWNNAME'))}</STQGODOWNNAME><STQBATCHNAME>${e(txt(b, 'BATCHNAME'))}</STQBATCHNAME><STQGODOWNQTY>${e(txt(b, 'OPENINGBALANCE').split('=')[0]!.trim())}</STQGODOWNQTY>`).join('')}</ENVELOPE>`
  // the masters: the same records, every balance another one
  const masters = parseXml(file)
  for (const l of findAll(masters, 'LEDGER')) { l.kids = l.kids.filter(k => k.tag !== 'BILLALLOCATIONS.LIST'); for (const k of l.kids) if (k.tag === 'OPENINGBALANCE') k.text = '-123.00' }
  for (const i of findAll(masters, 'STOCKITEM')) for (const b of lots(i)) for (const k of b.kids) { if (k.tag === 'OPENINGBALANCE') k.text = ` 7 ${unit(k.text)}`; if (k.tag === 'OPENINGVALUE') k.text = '-7.00' }
  return { masters: masters.kids.map(write).join(''), answers, query }
}
