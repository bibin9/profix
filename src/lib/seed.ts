import { industryDefaults } from './industry'
import type { Data, Item, Party, EnquirySource } from './types'
import { ENQUIRY_SOURCES } from './types'
import { seedRoles, seedUsers } from './access'
import { CHART } from './accounting'
import { seedPeopleAndBooks, seedBankStatement } from './seedBooks'
import { defaultApprovalRules, seedApprovals } from './approvals'
import { seedBuying } from './buying'
import { seedSelling } from './selling'
import { seedFinance } from './tax'
import { seedStock, tracking, createStockEntry } from './stock'
import { seedControl } from './control'
import { seedFx } from './fx'
import { seedProjects } from './projects'
import { seedManufacturing } from './manufacturing'
import { seedCustomize } from './customize'
import { seedGroup } from './group'
import { seedPortal } from './portal'
import { seedApi } from './api'
import { seedEInvoice } from './einvoice'
import { seedWhatsApp } from './whatsapp'
import { seedLc } from './lc'
import { seedWoo } from './woo'
import { seedEstimates } from './estimate'
import { seedWorkforce } from './eos'
import { seedAssist } from './ai'
import { seedQuality } from './quality'
import { seedReminders } from './reminders'
import { seedCommissions } from './commissions'
import { seedSubcontracting } from './subcontract'
import { seedCrm, seedCrmActivity } from './crm'
import { seedTalent } from './talent'
import { seedTerms } from './terms'
import { seedBooks2 } from './books'
import { seedShipping } from './shipping'
import { seedCrmPlus } from './crmplus'
import { seedUnits } from './units'
import { seedCheckins } from './checkin'
import { seedDevices } from './punch'
import { seedMusters } from './muster'
import { createExpenseBill, receiveCustomer } from './accounting'
import { seedVariants, variantsOf } from './variants'
import { seedPos } from './pos'
import { DEFAULT_CONTROLS, seedTrade, seedTradeBooks } from './trade'
import { seedAccountGroups } from './coa'
import { seedBankFeed } from './cashai'
import { addDays, daysBetween, mulberry32, round2, today } from './util'
import { buildIndex, createDeal, createEnquiry, quoteEnquiry, createPO, createSO, createTransfer, deliverSO, dispatchTransfer, key, moveDeal, postOpening, receivePO, receiveTransfer, invoiceBalance } from './engine'

export const DATA_VERSION = 35
export const DEMO = { sku: 'LED-12', barcode: '100002', fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', branch: 'BR-SHJ' }

const ITEMS: Item[] = [
  { sku: 'LED-06', name: 'LED Panel 6W', barcode: '100001', uom: 'PCS', category: 'Lighting', group: 'Indoor Lighting', cost: 14, price: 24, reorderLevel: 15 },
  { sku: 'LED-12', name: 'LED Panel 12W', barcode: '100002', uom: 'PCS', category: 'Lighting', group: 'Indoor Lighting', cost: 22, price: 38, reorderLevel: 10 },
  { sku: 'LED-18', name: 'LED Panel 18W', barcode: '100003', uom: 'PCS', category: 'Lighting', group: 'Indoor Lighting', cost: 29, price: 49, reorderLevel: 10 },
  { sku: 'BLB-09', name: 'LED Bulb 9W E27', barcode: '100010', uom: 'PCS', category: 'Lighting', group: 'Indoor Lighting', cost: 4.5, price: 9, reorderLevel: 60 },
  { sku: 'TUB-T8', name: 'LED Tube T8 18W 1200mm', barcode: '100020', uom: 'PCS', category: 'Lighting', group: 'Indoor Lighting', cost: 11, price: 19, reorderLevel: 25 },
  { sku: 'FLD-50', name: 'LED Floodlight 50W IP65', barcode: '100030', uom: 'PCS', category: 'Lighting', group: 'Outdoor Lighting', cost: 58, price: 95, reorderLevel: 8 },
  { sku: 'STL-100', name: 'LED Street Light 100W', barcode: '100031', uom: 'PCS', category: 'Lighting', group: 'Outdoor Lighting', cost: 240, price: 365, reorderLevel: 4 },
  { sku: 'CBL-25', name: 'Copper Cable 2.5mm² (100m)', barcode: '200010', uom: 'ROLL', category: 'Cables & Wiring', group: 'Power Cables', cost: 165, price: 230, reorderLevel: 12 },
  { sku: 'CBL-40', name: 'Copper Cable 4mm² (100m)', barcode: '200011', uom: 'ROLL', category: 'Cables & Wiring', group: 'Power Cables', cost: 260, price: 355, reorderLevel: 8 },
  { sku: 'CND-20', name: 'PVC Conduit 20mm (3m length)', barcode: '200020', uom: 'LEN', category: 'Cables & Wiring', group: 'Conduits', cost: 3.2, price: 6, reorderLevel: 150 },
  { sku: 'SWT-1G', name: 'Switch 1 Gang 10A', barcode: '300010', uom: 'PCS', category: 'Switchgear', group: 'Wiring Devices', cost: 6.5, price: 12, reorderLevel: 50 },
  { sku: 'SKT-13A', name: 'Switched Socket 13A', barcode: '300011', uom: 'PCS', category: 'Switchgear', group: 'Wiring Devices', cost: 9, price: 16, reorderLevel: 50 },
  { sku: 'MCB-32', name: 'MCB 32A Single Pole', barcode: '300020', uom: 'PCS', category: 'Switchgear', group: 'Protection', cost: 18, price: 31, reorderLevel: 20 },
  { sku: 'DB-12W', name: 'Distribution Board 12 Way', barcode: '300021', uom: 'PCS', category: 'Switchgear', group: 'Protection', cost: 145, price: 210, reorderLevel: 5 },
  { sku: 'EXT-04', name: 'Extension Cord 4-Way 3m', barcode: '400010', uom: 'PCS', category: 'Accessories', group: 'Power Accessories', cost: 21, price: 35, reorderLevel: 20 },
  { sku: 'ADP-UK', name: 'Travel Adapter UK 3-Pin', barcode: '400011', uom: 'BOX', category: 'Accessories', group: 'Power Accessories', cost: 7, price: 13, reorderLevel: 30 },
]
const P = (id: string, code: string, name: string, contact: string, phone: string, email: string, city: string, creditDays: number, stage?: Party['stage']): Party =>
  ({ id, code, name, contact, phone, email, city, trn: `1000${code.replace(/\D/g, '')}48270003`, creditDays, stage })
/** Street address and emirate of the sample customers: every document to a customer prints them (25 Dec). */
const ADDRESS: Record<string, [string, string]> = {
  c1: ['Office 1204, Al Khaleej Tower, Business Bay', 'Dubai'],
  c2: ['Shop 7, Jumeirah Beach Road, Umm Suqeim 2', 'Dubai'],
  c3: ['Floor 9, Corniche Street, Al Khalidiyah', 'Abu Dhabi'],
  c4: ['Warehouse 14, Industrial Area 6', 'Sharjah'],
  c5: ['Level 3, Marina Walk, Dubai Marina', 'Dubai'],
  c6: ['Plot 88, Street 12, Mussafah M-17', 'Abu Dhabi'],
  c7: ['Office 402, Oasis Centre, Al Quoz 1', 'Dubai'],
  c8: ['Unit 21, Al Qasba Canal Road', 'Sharjah'],
  c9: ['Seaview Campus, Al Wasl Road, Jumeirah 1', 'Dubai'],
  c10: ['Management Office, Rimal Mall, Al Reem Island', 'Abu Dhabi'],
  c11: ['Building 212, Way 4015, Ruwi', ''],
}
const CUSTOMERS: Party[] = ([
  P('c1', 'C-001', 'Gulf Spark Contracting LLC', 'Rashid Al Amiri', '+971 4 555 0141', 'rashid@gulfspark.example', 'Dubai', 30, 'Customer'),
  P('c2', 'C-002', 'Desert Rose Interiors', 'Mira Kapoor', '+971 4 555 0162', 'mira@desertrose.example', 'Dubai', 45, 'Customer'),
  P('c3', 'C-003', 'Corniche Facilities Management', 'Omar Haddad', '+971 2 555 0113', 'omar@cornichefm.example', 'Abu Dhabi', 60, 'Customer'),
  P('c4', 'C-004', 'Al Majaz Electrical Works', 'Faisal Noor', '+971 6 555 0174', 'faisal@majazworks.example', 'Sharjah', 30, 'Customer'),
  P('c5', 'C-005', 'Blue Dhow Hospitality Group', 'Elena Petrova', '+971 4 555 0185', 'elena@bluedhow.example', 'Dubai', 45, 'Customer'),
  P('c6', 'C-006', 'Mussafah Industrial Services', 'Ahmed Saleh', '+971 2 555 0196', 'ahmed@mussafahis.example', 'Abu Dhabi', 30, 'Customer'),
  P('c7', 'C-007', 'Palm Grove Property Maintenance', 'Grace Mensah', '+971 4 555 0127', 'grace@palmgrovepm.example', 'Dubai', 30, 'Customer'),
  P('c8', 'C-008', 'Qasba Retail Fit-Out', 'Yousef Karim', '+971 6 555 0138', 'yousef@qasbafitout.example', 'Sharjah', 45, 'Customer'),
  P('c9', 'C-009', 'Seaview Schools Group', 'Hannah Lee', '+971 4 555 0149', 'facilities@seaview.example', 'Dubai', 30, 'Lead'),
  P('c10', 'C-010', 'Rimal Mall Management', 'Karan Mehta', '+971 2 555 0150', 'karan@rimalmall.example', 'Abu Dhabi', 45, 'Qualified'),
  // export customer: goods leave the UAE, so its invoices are zero-rated
  { ...P('c11', 'C-011', 'Muscat Lighting Trading SPC', 'Salim Al Habsi', '+968 2455 0161', 'salim@muscatlighting.example', 'Muscat', 30, 'Customer'), trn: '', vatTreatment: 'zero', country: 'OM' },
] as Party[]).map(p => ({ ...p, address: ADDRESS[p.id][0], ...(ADDRESS[p.id][1] ? { state: ADDRESS[p.id][1] } : {}) }))
const SUPPLIERS: Party[] = [
  // overseas: bills from Shenzhen carry no UAE VAT, so we account for it under the reverse charge
  { ...P('s1', 'S-001', 'Brightway Lighting Manufacturing Co.', 'Li Wei', '+86 755 555 0101', 'export@brightway.example', 'Shenzhen', 60), trn: '', vatTreatment: 'overseas', country: 'CN' },
  P('s2', 'S-002', 'Coralline Cable Industries FZE', 'Priya Nair', '+971 4 555 0202', 'sales@coralline.example', 'Jebel Ali', 45),
  P('s3', 'S-003', 'Northgate Switchgear Trading LLC', 'Samir Aziz', '+971 6 555 0303', 'orders@northgate.example', 'Sharjah', 30),
  P('s4', 'S-004', 'Lumenbay Accessories FZCO', 'Daniel Ortiz', '+971 4 555 0404', 'hello@lumenbay.example', 'Dubai', 30),
]
const supplierFor = (it: Item) => it.category === 'Lighting' ? 's1' : it.category === 'Cables & Wiring' ? 's2' : it.category === 'Switchgear' ? 's3' : 's4'
const custByWh: Record<string, string[]> = { 'WH-DXB-MAIN': ['c1', 'c2', 'c5', 'c7'], 'WH-DXB-AQZ': ['c2', 'c5', 'c7'], 'WH-SHJ': ['c4', 'c8'], 'WH-AUH-MUS': ['c3', 'c6'] }

export function emptyData(): Data {
  return {
    version: DATA_VERSION, seededOn: today(),
    company: { name: 'Delmon Trading', legalName: 'Delmon Trading LLC', trn: '100458270300003', address: 'Warehouse 14, Al Qusais Industrial Area 2, Dubai, UAE',
      phone: '+971 4 555 0100', email: 'accounts@marwacoast.example', currency: 'AED', vatRate: 0.05, fiscalYearStart: '01-01', docFooter: 'Thank you for your business.', approvals: defaultApprovalRules(), country: 'ae', ...industryDefaults(['trading', 'contracting']) },
    branches: [
      { id: 'BR-DXB', code: 'DXB', name: 'Dubai', city: 'Dubai' },
      { id: 'BR-SHJ', code: 'SHJ', name: 'Sharjah', city: 'Sharjah' },
      { id: 'BR-AUH', code: 'AUH', name: 'Abu Dhabi', city: 'Abu Dhabi' },
    ],
    warehouses: [
      { id: 'WH-DXB-MAIN', code: 'DXB-MAIN', name: 'Dubai Main Warehouse', branchId: 'BR-DXB' },
      { id: 'WH-DXB-AQZ', code: 'DXB-AQZ', name: 'Dubai Al Quoz Store', branchId: 'BR-DXB' },
      { id: 'WH-SHJ', code: 'SHJ', name: 'Sharjah Branch Warehouse', branchId: 'BR-SHJ' },
      { id: 'WH-AUH-MUS', code: 'AUH-MUS', name: 'Abu Dhabi Mussafah Warehouse', branchId: 'BR-AUH' },
    ],
    items: ITEMS.map(i => ({ ...i })),
    accounts: CHART.map(a => ({ ...a })),
    customers: CUSTOMERS.map(c => ({ ...c })), suppliers: SUPPLIERS.map(s => ({ ...s })),
    pos: [], transfers: [], salesOrders: [], invoices: [], enquiries: [], quotations: [], approvals: [], audit: [], materialRequests: [], rfqs: [], purchaseReturns: [], openings: [], deals: [], roles: seedRoles(), users: seedUsers(), movements: [],
    employees: [], leaves: [], attendance: [], payrolls: [], bills: [], payments: [], journals: [], bankRecs: {},
    counters: { C: 10, S: 4 }, seq: 0,
  }
}

/** Deterministic demo dataset, dated relative to today. */
export function seedData(): Data {
  const d = emptyData()
  // the sample history is written with past dates, so nobody is frozen while it is made; after that the default applies
  d.company.controls = { ...DEFAULT_CONTROLS, freezeAfter: 0 }
  const T = today()
  const rnd = mulberry32(20261128)
  const D0 = addDays(T, -120)
  const WHS = d.warehouses.map(w => w.id)
  const MAIN = 'WH-DXB-MAIN'
  const generic = ITEMS.filter(i => i.sku !== DEMO.sku)
  const bal = new Map<string, number>()
  const add = (sku: string, wh: string, q: number) => bal.set(key(sku, wh), (bal.get(key(sku, wh)) ?? 0) + q)
  const b = (sku: string, wh: string) => bal.get(key(sku, wh)) ?? 0
  const targets: Record<string, number> = { [key('SKT-13A', 'WH-SHJ')]: 32, [key('FLD-50', 'WH-AUH-MUS')]: 3, [key('MCB-32', 'WH-DXB-AQZ')]: 12 }
  const priceOf = (it: Item) => round2(it.price * (0.95 + rnd() * 0.08))
  const cust = (wh: string) => { const l = custByWh[wh]; return l[Math.floor(rnd() * l.length)] }
  const sell = (wh: string, date: string, lines: { sku: string; qty: number }[]) => {
    if (!lines.length) return
    const so = createSO(d, { customerId: cust(wh), wh, date: addDays(date, -1), lines: lines.map(l => ({ ...l, price: priceOf(ITEMS.find(i => i.sku === l.sku)!) })) })
    deliverSO(d, so.id, date)
  }

  // Opening stock (all items)
  const open: { sku: string; wh: string; qty: number; cost: number }[] = []
  for (const it of generic) for (const wh of WHS) {
    const qty = wh === MAIN ? it.reorderLevel * 8 : it.reorderLevel * 3
    open.push({ sku: it.sku, wh, qty, cost: it.cost }); add(it.sku, wh, qty)
  }
  open.push({ sku: 'LED-12', wh: MAIN, qty: 60, cost: 22 }, { sku: 'LED-12', wh: 'WH-DXB-AQZ', qty: 15, cost: 22 },
    { sku: 'LED-12', wh: 'WH-SHJ', qty: 20, cost: 22 }, { sku: 'LED-12', wh: 'WH-AUH-MUS', qty: 18, cost: 22 })
  postOpening(d, D0, open)

  // LED-12 scripted story → Dubai Main 84, Sharjah 6, no open transfer
  const led = (offset: number) => addDays(T, offset)
  sell(MAIN, led(-96), [{ sku: 'LED-12', qty: 12 }])
  sell('WH-SHJ', led(-88), [{ sku: 'LED-12', qty: 10 }])
  const ledPo = createPO(d, { supplierId: 's1', wh: MAIN, date: led(-82), expected: led(-75), lines: [{ sku: 'LED-12', qty: 100, cost: 23 }] })
  receivePO(d, ledPo.id, [{ sku: 'LED-12', qty: 100 }], led(-75))
  const ledTrf = createTransfer(d, { fromWh: MAIN, toWh: 'WH-SHJ', date: led(-46), lines: [{ sku: 'LED-12', qty: 20 }], note: 'Replenish Sharjah showroom demand' })
  dispatchTransfer(d, ledTrf.id, led(-45)); receiveTransfer(d, ledTrf.id, [{ sku: 'LED-12', qty: 20 }], led(-43))
  sell(MAIN, led(-38), [{ sku: 'LED-12', qty: 24 }])
  sell('WH-SHJ', led(-30), [{ sku: 'LED-12', qty: 12 }])
  sell(MAIN, led(-12), [{ sku: 'LED-12', qty: 20 }])
  sell('WH-SHJ', led(-6), [{ sku: 'LED-12', qty: 12 }])
  sell('WH-DXB-AQZ', led(-20), [{ sku: 'LED-12', qty: 3 }])
  sell('WH-AUH-MUS', led(-15), [{ sku: 'LED-12', qty: 4 }])

  // Weekly generic trading activity
  for (let w = 0; w < 16; w++) {
    const base = addDays(D0, 7 * (w + 1))
    for (const wh of WHS) {
      const lines: { sku: string; qty: number }[] = []
      for (const it of generic) {
        if (rnd() > 0.6) continue
        const mult = wh === MAIN ? 0.5 + rnd() * 1.5 : 0.3 + rnd() * 0.7
        const q = Math.max(1, Math.round(it.reorderLevel * mult))
        if (b(it.sku, wh) - q < Math.ceil(it.reorderLevel * 1.2)) continue
        lines.push({ sku: it.sku, qty: q }); add(it.sku, wh, -q)
      }
      sell(wh, base, lines)
    }
    for (const wh of WHS) {
      if (wh === MAIN) continue
      const lines: { sku: string; qty: number }[] = []
      for (const it of generic) {
        if (targets[key(it.sku, wh)] !== undefined) continue
        const q = it.reorderLevel * 3
        if (b(it.sku, wh) < it.reorderLevel * 2 && b(it.sku, MAIN) - q >= it.reorderLevel * 4) { lines.push({ sku: it.sku, qty: q }); add(it.sku, MAIN, -q) }
      }
      if (!lines.length) continue
      const t = createTransfer(d, { fromWh: MAIN, toWh: wh, date: addDays(base, 1), lines })
      dispatchTransfer(d, t.id, addDays(base, 2)); receiveTransfer(d, t.id, lines, addDays(base, 4))
      for (const l of lines) add(l.sku, wh, l.qty)
    }
    const bySup = new Map<string, { sku: string; qty: number; cost: number }[]>()
    for (const it of generic) {
      if (b(it.sku, MAIN) >= it.reorderLevel * 5) continue
      const s = supplierFor(it); const arr = bySup.get(s) ?? []
      arr.push({ sku: it.sku, qty: it.reorderLevel * 8, cost: round2(it.cost * (0.96 + rnd() * 0.08)) }); bySup.set(s, arr)
    }
    for (const [s, lines] of bySup) {
      if (w === 15) continue
      const po = createPO(d, { supplierId: s, wh: MAIN, date: addDays(base, 2), expected: addDays(base, 6), lines })
      receivePO(d, po.id, lines.map(l => ({ sku: l.sku, qty: l.qty })), addDays(base, 6))
      for (const l of lines) add(l.sku, MAIN, l.qty)
    }
  }
  // Weekly B2B project orders: bought in for the job and delivered within days (stock nets to zero)
  const PROJECT = ['FLD-50', 'STL-100', 'LED-18', 'TUB-T8', 'DB-12W', 'MCB-32', 'CBL-40', 'LED-06']
  const projCust = ['c1', 'c3', 'c5', 'c6', 'c7', 'c2']
  for (let w = 0; w < 17; w++) {
    const day = addDays(D0, 7 * w + 4)
    if (day > addDays(T, -2)) break
    const picks = [...PROJECT].sort(() => rnd() - 0.5).slice(0, 3)
    const budget = 95000 + rnd() * 40000
    const lines = picks.map(sku => { const it = ITEMS.find(i => i.sku === sku)!; return { sku, qty: Math.max(5, Math.round(budget / 3 / it.price)) } })
    const bySup = new Map<string, { sku: string; qty: number; cost: number }[]>()
    for (const l of lines) { const it = ITEMS.find(i => i.sku === l.sku)!; const s = supplierFor(it); const a = bySup.get(s) ?? []; a.push({ ...l, cost: round2(it.cost * (0.97 + rnd() * 0.05)) }); bySup.set(s, a) }
    for (const [s, pl] of bySup) { const po = createPO(d, { supplierId: s, wh: MAIN, date: addDays(day, -6), expected: addDays(day, -2), lines: pl, note: 'Project stock' }); receivePO(d, po.id, pl.map(l => ({ sku: l.sku, qty: l.qty })), addDays(day, -2)) }
    const so = createSO(d, { customerId: projCust[w % projCust.length], wh: MAIN, date: addDays(day, -1), lines: lines.map(l => ({ ...l, price: round2(ITEMS.find(i => i.sku === l.sku)!.price * (0.93 + rnd() * 0.04)) })) })
    deliverSO(d, so.id, day)
  }
  // Drive the targeted low-stock pairs (other than LED-12)
  for (const [k, target] of Object.entries(targets)) {
    const [sku, wh] = k.split('|')
    const q = b(sku, wh) - target
    if (q > 0) { sell(wh, addDays(T, -3), [{ sku, qty: q }]); add(sku, wh, -q) }
  }

  // Open stock in transit (none for LED-12)
  const t1 = createTransfer(d, { fromWh: MAIN, toWh: 'WH-AUH-MUS', date: addDays(T, -3), lines: [{ sku: 'CBL-25', qty: 10 }, { sku: 'CBL-40', qty: 6 }], note: 'Mussafah project stock' })
  dispatchTransfer(d, t1.id, addDays(T, -2)); receiveTransfer(d, t1.id, [{ sku: 'CBL-25', qty: 6 }], addDays(T, -1))
  const t2 = createTransfer(d, { fromWh: MAIN, toWh: 'WH-SHJ', date: addDays(T, -1), lines: [{ sku: 'SWT-1G', qty: 60 }], note: 'Weekly wiring devices top-up' })
  dispatchTransfer(d, t2.id, addDays(T, -1))
  createTransfer(d, { fromWh: MAIN, toWh: 'WH-DXB-AQZ', date: T, lines: [{ sku: 'EXT-04', qty: 20 }], note: 'Showroom display stock' })

  // Open purchase orders
  createPO(d, { supplierId: 's1', wh: MAIN, date: addDays(T, -4), expected: addDays(T, 5), lines: [{ sku: 'LED-18', qty: 60, cost: 28.5 }, { sku: 'LED-06', qty: 80, cost: 13.8 }] })
  const p2 = createPO(d, { supplierId: 's2', wh: MAIN, date: addDays(T, -12), expected: addDays(T, -3), lines: [{ sku: 'CBL-25', qty: 40, cost: 163 }] })
  receivePO(d, p2.id, [{ sku: 'CBL-25', qty: 15 }], addDays(T, -5))
  createPO(d, { supplierId: 's3', wh: 'WH-DXB-AQZ', date: addDays(T, -14), expected: addDays(T, -6), lines: [{ sku: 'MCB-32', qty: 40, cost: 17.6 }, { sku: 'DB-12W', qty: 6, cost: 142 }] })

  // Open (confirmed, undelivered) sales orders at Dubai Main
  createSO(d, { customerId: 'c1', wh: MAIN, date: addDays(T, -1), lines: [{ sku: 'TUB-T8', qty: 40, price: 18.5 }, { sku: 'SWT-1G', qty: 60, price: 11.5 }] })
  createSO(d, { customerId: 'c5', wh: MAIN, date: T, lines: [{ sku: 'FLD-50', qty: 6, price: 92 }] })

  // Sales pipeline
  const deals: [string, string, string, string, number, number, string, [string, number][]][] = [
    ['Seaview Schools classroom lighting retrofit', 'c9', 'Lead', 'Aisha', -6, 45, MAIN, [['LED-18', 240], ['LED-12', 120]]],
    ['Rimal Mall car park floodlights', 'c10', 'Qualified', 'Rohan', -12, 30, 'WH-AUH-MUS', [['FLD-50', 40], ['STL-100', 12]]],
    ['Palm Grove villa rewiring batch', 'c7', 'Lead', 'Aisha', -3, 50, MAIN, [['CBL-25', 30], ['SWT-1G', 200], ['SKT-13A', 160]]],
    ['Blue Dhow hotel corridor panels', 'c5', 'Proposal', 'Rohan', -18, 14, MAIN, [['LED-12', 180], ['LED-06', 120]]],
    ['Corniche FM switchgear refresh', 'c3', 'Proposal', 'Fatima', -15, 21, 'WH-AUH-MUS', [['MCB-32', 120], ['DB-12W', 18]]],
    ['Al Majaz warehouse LED upgrade', 'c4', 'Negotiation', 'Fatima', -25, 7, 'WH-SHJ', [['TUB-T8', 150], ['LED-12', 4]]],
    ['Qasba Retail shop fit-out', 'c8', 'Negotiation', 'Aisha', -20, 10, 'WH-SHJ', [['SKT-13A', 25], ['SWT-1G', 30], ['EXT-04', 10]]],
    ['Gulf Spark tower lobby lighting', 'c1', 'Won', 'Rohan', -28, 2, MAIN, [['LED-18', 30], ['FLD-50', 6]]],
    ['Desert Rose showroom accessories', 'c2', 'Lost', 'Fatima', -40, -10, 'WH-DXB-AQZ', [['ADP-UK', 80], ['EXT-04', 20]]],
  ]
  for (const [title, cid, stage, owner, start, close, wh, lines] of deals) {
    const deal = createDeal(d, { title, customerId: cid, owner, wh, date: addDays(T, start), expectedClose: addDays(T, close),
      lines: lines.map(([sku, qty]) => ({ sku, qty, price: round2(ITEMS.find(i => i.sku === sku)!.price * 0.95) })) })
    const order = ['Lead', 'Qualified', 'Proposal', 'Negotiation', 'Won'] as const
    const target = stage as typeof deal.stage
    if (target === 'Lost') moveDeal(d, deal.id, 'Lost', addDays(T, start + 9))
    else for (let i = 1; i <= order.indexOf(target as typeof order[number]); i++) moveDeal(d, deal.id, order[i], addDays(T, start + i * 4))
  }

  seedEnquiries(d, T, rnd)

  // Receivables: settle most older invoices deterministically
  for (const inv of d.invoices) {
    const late = -((new Date(inv.dueDate).getTime() - new Date(T).getTime()) / 86400000)
    const r = rnd()
    if (late > 75) inv.paid = r < 0.1 ? round2(inv.total * 0.4) : inv.total
    else if (late > 40) inv.paid = r < 0.22 ? 0 : r < 0.32 ? round2(inv.total / 2) : inv.total
    else if (late > 10) inv.paid = r < 0.4 ? 0 : inv.total
    else if (late > 0) inv.paid = r < 0.7 ? 0 : inv.total
    else inv.paid = r < 0.15 ? inv.total : 0
  }
  seedPeopleAndBooks(d, T, rnd)
  seedApprovals(d, T)
  seedBuying(d, T)
  seedSelling(d, T)
  seedStock(d, T)
  seedControl(d, T)
  seedFx(d, T)
  seedManufacturing(d, T)
  seedProjects(d, T, tracking(buildIndex(d)).units, p => { createStockEntry(d, { purpose: 'Material Issue', wh: 'WH-DXB-MAIN', lines: [{ sku: p.sku, qty: p.qty }], reason: p.reason, date: p.date, projectId: p.projectId }, 'u3') })
  seedTradeBooks(d, T)
  seedFinance(d, T)
  seedCustomize(d, T)
  seedGroup(d, T)
  seedPortal(d)
  seedApi(d, T)
  seedEstimates(d, T)
  seedWorkforce(d, T)
  seedQuality(d, T)
  seedVariants(d)
  // showroom stock of the slim panels: popular sizes in depth, daylight 24W not stocked yet
  const qtys: Record<string, number> = { '12-30': 24, '12-40': 30, '12-65': 12, '18-30': 18, '18-40': 26, '18-65': 8, '24-30': 6, '24-40': 10 }
  const vl = variantsOf(d, 'PNL-SLIM').map(v => ({ sku: v.sku, qty: qtys[v.sku.slice(9)] ?? 0, cost: v.cost })).filter(l => l.qty)
  const vpo = createPO(d, { supplierId: 's1', wh: 'WH-DXB-AQZ', date: addDays(T, -14), expected: addDays(T, -6), lines: vl })
  receivePO(d, vpo.id, vl.map(l => ({ sku: l.sku, qty: l.qty })), addDays(T, -6))
  seedPos(d, T)
  seedAssist(T, p => { createExpenseBill(d, p) })
  seedLc(d, T)
  seedBankStatement(d, T)
  seedBankFeed(d, buildIndex(d), T)
  seedCommissions(d)
  seedSubcontracting(d, T)
  seedCrm(d, T)
  seedCrmActivity(d, T)
  seedCrmPlus(d, T)
  seedTalent(d, T)
  seedUnits(d)
  seedTerms(d, T, { createExpenseBill })
  seedCheckins(d, T)
  seedDevices(d)
  seedMusters(d, T)
  seedReminders(d, T)
  seedBooks2(d, T)
  seedShipping(d, T)
  seedSalesBase(d, T, rnd)
  seedTrade(d)
  seedTargets(d, T)
  seedWoo(d)
  seedReportAttrs(d)
  seedAccountGroups(d)
  seedEInvoice(d, T)
  seedWhatsApp(d, T)
  delete d.company.controls?.freezeAfter
  // the sample customers who have owed for long have a number of their own, so the sample sales and portal go on
  const owes = new Set(d.invoices.filter(i => invoiceBalance(i) > 0.005 && daysBetween(i.dueDate, T) > 30).map(i => i.customerId))
  for (const c of d.customers) if (owes.has(c.id)) c.freezeDays = 120
  return d
}

/** Brand, division, department, colour and size on items, and category, type and slab on customers,
 *  so the brand, department, division and customer category sales reports have something to show. */
export function seedReportAttrs(d: Data) {
  const BRAND: Record<string, string> = { LED: 'Lumora', BLB: 'Lumora', TUB: 'Lumora', PNL: 'Lumora', FLD: 'BrightPro', STL: 'BrightPro', CBL: 'Ducab', CND: 'Polyflex', SWT: 'Nexa', SKT: 'Nexa', MCB: 'Voltguard', DB: 'Voltguard', EXT: 'Homeline', ADP: 'Homeline' }
  const DEPT: Record<string, string> = { Lighting: 'Lighting', 'Cables & Wiring': 'Cables', Switchgear: 'Electrical', Accessories: 'Retail' }
  for (const it of d.items) {
    const pre = it.sku.split('-')[0]
    it.brand ??= BRAND[pre] ?? (it.paper ? 'Silver Star Paper' : 'Generic')
    it.division ??= it.category === 'Lighting' ? 'Lighting division' : it.paper ? 'Paper division' : 'Electrical division'
    it.department ??= DEPT[it.category] ?? it.category
    it.itemType ??= it.uom === 'ROLL' || it.uom === 'LEN' ? 'Bulk' : 'Unit'
    if (pre === 'SWT' || pre === 'SKT') { it.color ??= 'White'; it.finish ??= 'Gloss' }
    const w = it.name.match(/(\d+)W\b/); if (w) it.size ??= `${w[1]}W`
  }
  // a few counter sales settled in cash on the day, so the direct cash sales report has rows
  const open = d.invoices.filter(i => !i.opening && !i.paid && i.total > 0 && i.total < 15000 && (!d.company.lockDate || i.date > d.company.lockDate) && !(d.posSales ?? []).some(p => p.invoiceId === i.id))
    .sort((a, b) => b.date.localeCompare(a.date)).filter((_, n) => n % 3 === 0).slice(0, 6)
  for (const inv of open) { try { receiveCustomer(d, inv.id, inv.total, '1120', inv.date) } catch { /* period closed */ } }
  // segment (what kind of business), type (how they buy) and area, then the ABC slab from what they actually bought
  const ATTR: Record<string, [string, string, string]> = {
    c1: ['Contractor', 'Project', 'Business Bay'], c2: ['Interior fit-out', 'Trade', 'Al Quoz'], c3: ['Facility management', 'Key account', 'Corniche'], c4: ['Contractor', 'Trade', 'Al Majaz'],
    c5: ['Hospitality', 'Key account', 'Dubai Marina'], c6: ['Industrial', 'Project', 'Mussafah'], c7: ['Facility management', 'Trade', 'Palm Jumeirah'], c8: ['Interior fit-out', 'Trade', 'Al Qasba'],
    c9: ['Education', 'Key account', 'Jumeirah'], c10: ['Retail & malls', 'Key account', 'Al Reem Island'], c11: ['Distributor', 'Export', 'Ruwi'], 'c-walkin': ['Walk-in', 'Cash', 'Showroom'],
  }
  const CAT = ['Contractor', 'Interior fit-out', 'Facility management', 'Industrial'], TYPE = ['Trade', 'Project', 'Key account']
  d.customers.forEach((c, i) => {
    const a = c.internal ? ['Group company', 'Intercompany', ''] : ATTR[c.id]
    c.category ??= a?.[0] ?? CAT[i % CAT.length]; c.customerType ??= a?.[1] ?? TYPE[i % TYPE.length]; if (a?.[2]) c.area ??= a[2]
  })
  const yearly = new Map<string, number>()
  for (const i of d.invoices) if (!i.interco) yearly.set(i.customerId, (yearly.get(i.customerId) ?? 0) + i.net)
  const ranked = [...yearly].sort((a, b) => b[1] - a[1]), all = ranked.reduce((s, [, v]) => s + v, 0)
  let run = 0
  for (const [id, v] of ranked) { const c = d.customers.find(x => x.id === id); if (c) c.slab ??= run < all * 0.8 ? 'A' : run < all * 0.95 ? 'B' : 'C'; run += v }
  for (const c of d.customers) c.slab ??= 'C'
}

/** More customers across the emirates and the GCC, won over the last two months, so the area, customer type and
 *  customer base reports have a real spread; stock for each order is bought in for it, so stock levels do not move. */
export function seedSalesBase(d: Data, T: string, rnd: () => number) {
  const NEW: [string, string, string, string, number, string, string, string, string, string | undefined][] = [
    // id, name, contact, city, credit days, area, segment, type, sales rep (employee), country. Key accounts can sit with a salesman from another area.
    ['c21', 'Ajman Builders Supply Co.', 'Tariq Mansoor', 'Ajman', 30, 'Al Jurf', 'Retail & malls', 'Trade', 'e4', undefined],
    ['c22', 'Ras Al Khaimah Marine Contracting', 'Vikram Shetty', 'Ras Al Khaimah', 45, 'Al Hamra', 'Contractor', 'Project', 'e4', undefined],
    ['c23', 'Fujairah Port Services LLC', 'Noura Al Kaabi', 'Fujairah', 30, 'Port area', 'Facility management', 'Key account', 'e6', undefined],
    ['c24', 'Al Ain Oasis Hotels', 'Sanjay Menon', 'Al Ain', 45, 'Al Jimi', 'Hospitality', 'Key account', 'e6', undefined],
    ['c25', 'Khalifa City Villa Maintenance', 'Huda Saeed', 'Abu Dhabi', 30, 'Khalifa City', 'Facility management', 'Trade', 'e7', undefined],
    ['c26', 'Deira Lights Trading', 'Abdul Kareem', 'Dubai', 15, 'Deira', 'Retail & malls', 'Trade', 'e4', undefined],
    ['c27', 'Business Bay Fit-Out Studio', 'Chloe Martin', 'Dubai', 30, 'Business Bay', 'Interior fit-out', 'Project', 'e4', undefined],
    ['c28', 'Jebel Ali Logistics Park', 'Martin Fernandes', 'Dubai', 45, 'Jebel Ali', 'Industrial', 'Key account', 'e6', undefined],
    ['c29', 'Manama Electrical Distributors WLL', 'Ali Hasan', 'Manama', 30, 'Sitra', 'Distributor', 'Export', 'e6', 'BH'],
    ['c30', 'Dubai Hills Community School', 'Rachel Owens', 'Dubai', 30, 'Dubai Hills', 'Education', 'Key account', 'e4', undefined],
  ]
  const phone = (n: number) => `+971 4 555 0${300 + n}`
  for (const [id, name, contact, city, creditDays, area, category, customerType, salesRep, country] of NEW) {
    if (d.customers.some(c => c.id === id)) continue
    const n = Number(id.slice(1))
    d.customers.push({ ...P(id, `C-${String(n).padStart(3, '0')}`, name, contact, phone(n), `${contact.split(' ')[0].toLowerCase()}@${name.split(' ')[0].toLowerCase()}.example`, city, creditDays, 'Customer'),
      address: `Office ${n}, ${area}`, ...(country ? {} : { state: city === 'Al Ain' ? 'Abu Dhabi' : city }),
      area, category, customerType, salesRep, ...(city === 'Ajman' || city === 'Ras Al Khaimah' ? { salesmanId: 'sm-004' } : {}), ...(country ? { country, trn: '', vatTreatment: 'zero' as const } : {}) })
    const c = d.customers.at(-1)!
    d.contacts?.push({ id: `con-${id}`, name: contact, partyType: 'customer', partyId: id, role: 'Purchasing', email: c.email, phone: c.phone, primary: true, optIn: true, lastContact: addDays(T, -(n % 9) - 2) })
  }
  const lock = d.company.lockDate
  const earliest = lock && addDays(lock, 1) > addDays(T, -70) ? addDays(lock, 1) : addDays(T, -70)
  const span = Math.max(1, daysBetween(earliest, addDays(T, -2)))
  const BASKET: Record<string, string[]> = {
    'Retail & malls': ['BLB-09', 'SWT-1G', 'SKT-13A', 'EXT-04', 'ADP-UK'], Contractor: ['CBL-25', 'CND-20', 'MCB-32', 'DB-12W', 'TUB-T8'], 'Facility management': ['TUB-T8', 'LED-06', 'MCB-32', 'SWT-1G'],
    Hospitality: ['LED-18', 'LED-06', 'STL-100', 'SKT-13A'], 'Interior fit-out': ['LED-06', 'SWT-1G', 'SKT-13A', 'CND-20'], Industrial: ['FLD-50', 'STL-100', 'CBL-40', 'DB-12W'],
    Distributor: ['LED-18', 'BLB-09', 'TUB-T8', 'FLD-50'], Education: ['LED-18', 'TUB-T8', 'SWT-1G', 'MCB-32'],
  }
  const SIZE: Record<string, number> = { 'Key account': 26000, Project: 32000, Trade: 7000, Export: 38000 }
  const MAIN = 'WH-DXB-MAIN'
  // when in the two months each account bought (fractions of the span): some are brand new, some went quiet after a few orders
  const WINDOW: Record<string, [number, number]> = { c21: [0, 0.4], c22: [0.1, 1], c23: [0.3, 1], c24: [0.75, 1], c25: [0, 0.35], c26: [0.2, 1], c27: [0.6, 1], c28: [0.05, 0.5], c29: [0.5, 1], c30: [0.8, 1] }
  for (const [id, , , , , , category, customerType] of NEW) {
    const orders = customerType === 'Trade' ? 4 : customerType === 'Export' ? 2 : 3
    const [a, b] = WINDOW[id] ?? [0, 1]
    for (let o = 0; o < orders; o++) {
      const day = addDays(earliest, Math.min(span, Math.round(span * (a + (b - a) * (o + rnd() * 0.8) / orders))))
      const budget = SIZE[customerType] * (0.7 + rnd() * 0.6)
      const skus = [...BASKET[category]].sort(() => rnd() - 0.5).slice(0, 2 + Math.floor(rnd() * 2))
      const lines = skus.map(sku => { const it = ITEMS.find(i => i.sku === sku)!; return { sku, qty: Math.max(2, Math.round(budget / skus.length / it.price)), price: round2(it.price * (0.94 + rnd() * 0.06)), cost: round2(it.cost * (0.97 + rnd() * 0.04)) } })
      try {
        const bySup = new Map<string, typeof lines>()
        for (const l of lines) { const s = supplierFor(ITEMS.find(i => i.sku === l.sku)!); bySup.set(s, [...bySup.get(s) ?? [], l]) }
        for (const [s, pl] of bySup) { const po = createPO(d, { supplierId: s, wh: MAIN, date: addDays(day, -3), expected: addDays(day, -1), lines: pl.map(l => ({ sku: l.sku, qty: l.qty, cost: l.cost })), note: 'Bought in for a customer order' }); receivePO(d, po.id, pl.map(l => ({ sku: l.sku, qty: l.qty })), addDays(day, -1)) }
        const so = createSO(d, { customerId: id, wh: MAIN, date: addDays(day, -1), lines: lines.map(l => ({ sku: l.sku, qty: l.qty, price: l.price })) })
        const inv = deliverSO(d, so.id, day)
        if (daysBetween(inv.dueDate, T) > 0 && rnd() < 0.75) receiveCustomer(d, inv.id, inv.total, '1120', addDays(inv.dueDate, -Math.floor(rnd() * 10)))
      } catch { /* a closed period or a control: skip this order */ }
    }
  }
}

/** Monthly targets for the last six months and the next one, busier in the cooler months, so target reports show hits and misses. */
export function seedTargets(d: Data, T: string) {
  const SEASON = [0.85, 0.9, 1, 1.1, 1.15, 1.2, 1.1]
  const m0 = T.slice(0, 7)
  const monthAdd = (m: string, k: number) => { const t = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + k, 1)); return t.toISOString().slice(0, 7) }
  // stretch on the standing target: the two strongest sellers were given more after the first months
  const STRETCH: Record<string, number> = { 'sm-001': 1.35, 'sm-003': 1.45 }
  d.salesmanTargets = []
  for (const s of d.salesmen ?? []) SEASON.forEach((f, k) => d.salesmanTargets!.push({ salesmanId: s.id, month: monthAdd(m0, k - 5), amount: Math.round(s.target * f * (k >= 2 ? STRETCH[s.id] ?? 1 : 1) / 5000) * 5000 }))
}

/** Enquiries and quotations behind the larger (project) orders, plus enquiries that were never quoted and
 *  quotations that were declined, expired or are still open, so each funnel stage feeds the next. */
function seedEnquiries(d: Data, T: string, rnd: () => number) {
  const owners = ['Aisha', 'Rohan', 'Fatima']
  const pick = <V,>(a: readonly V[]) => a[Math.floor(rnd() * a.length)]
  const from = addDays(T, -200)
  const value = (ls: { qty: number; price: number }[]) => ls.reduce((a, l) => a + l.qty * l.price, 0)
  const won = d.salesOrders.filter(so => so.date >= from && so.date < addDays(T, -1) && value(so.lines) >= 4000)
  type Spec = { date: string; customerId: string; wh: string; lines: { sku: string; qty: number; price: number }[]; quoteOn?: string; soId?: string; outcome: 'won' | 'declined' | 'expired' | 'open-quote' | 'lost' | 'open' }
  const specs: Spec[] = won.map(so => {
    const quoteOn = addDays(so.date, -(1 + Math.floor(rnd() * 4)))
    return { date: addDays(quoteOn, -(1 + Math.floor(rnd() * 5))), customerId: so.customerId, wh: so.wh, lines: so.lines, quoteOn, soId: so.id, outcome: 'won' as const }
  })
  // about 1.3 extra enquiries for every order won, spread over the same period
  const extra = Math.round(won.length * 1.3)
  for (let i = 0; i < extra; i++) {
    const base = pick(won.length ? won : d.salesOrders)
    const date = addDays(T, -Math.floor(rnd() * 200))
    const lines = base.lines.map(l => ({ ...l, qty: Math.max(1, Math.round(l.qty * (0.6 + rnd() * 0.8))) }))
    const age = -((new Date(date).getTime() - new Date(T).getTime()) / 86400000)
    const r = rnd()
    // half of the extra enquiries get a quotation; the rest are lost (or still open if recent)
    const outcome: Spec['outcome'] = r < 0.52
      ? (age < 16 ? 'open-quote' : rnd() < 0.6 ? 'declined' : 'expired')
      : (age < 10 ? 'open' : 'lost')
    const quoteOn = outcome === 'open' || outcome === 'lost' ? undefined : addDays(date, 1 + Math.floor(rnd() * 3))
    specs.push({ date, customerId: base.customerId, wh: base.wh, lines, quoteOn: quoteOn && quoteOn > T ? T : quoteOn, outcome })
  }
  specs.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  const subjects = ['Price request for', 'Project enquiry:', 'Requirement for', 'Tender clarification for', 'Repeat order request:']
  for (const sp of specs) {
    const first = d.items.find(i => i.sku === sp.lines[0].sku)
    const e = createEnquiry(d, { customerId: sp.customerId, source: pick(ENQUIRY_SOURCES) as EnquirySource, subject: `${pick(subjects)} ${first?.name ?? sp.lines[0].sku}`, owner: pick(owners), wh: sp.wh, date: sp.date,
      lines: sp.lines.map(l => ({ sku: l.sku, qty: l.qty, price: d.items.find(i => i.sku === l.sku)!.price })) })
    if (sp.outcome === 'lost') { e.status = 'Lost'; e.lostReason = pick(['Customer bought elsewhere', 'Budget postponed', 'Brand not approved', 'Delivery time too long']); continue }
    if (sp.outcome === 'open' || !sp.quoteOn) continue
    const q = quoteEnquiry(d, e.id, { date: sp.quoteOn, lines: sp.soId ? sp.lines : sp.lines.map(l => ({ ...l, price: round2(l.price * (0.94 + rnd() * 0.04)) })) })
    if (sp.outcome === 'won' && sp.soId) {
      const so = d.salesOrders.find(x => x.id === sp.soId)!
      q.status = 'Accepted'; q.decidedOn = so.date; q.soId = so.id; so.quoteId = q.id
      if (q.validUntil < so.date) q.validUntil = addDays(so.date, 3)
    } else if (sp.outcome === 'declined') { q.status = 'Declined'; q.decidedOn = addDays(sp.quoteOn, 4 + Math.floor(rnd() * 8)); if (q.decidedOn > T) q.decidedOn = T }
    else if (sp.outcome === 'expired') q.status = 'Expired'
  }
}
