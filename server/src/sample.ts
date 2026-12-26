import { withTx, type Db } from './db.js'
import { randomUUID } from 'node:crypto'
import { D } from './money.js'
import { stockIn, today } from './stock.js'
import { postJournal } from './ledger.js'
import { nextDocNo } from './numbering.js'
import { createCompany } from './company.js'
import { hashPassword } from './password.js'
import { ensureListValue } from './lists.js'
import { SAMPLE_ITEMS, SAMPLE_CUSTOMERS, SAMPLE_CUSTOMER_DETAILS, SAMPLE_SUPPLIERS } from './sample-data.js'

/** Fictional Marwa Coast Trading LLC with Dubai (two warehouses), Sharjah and Abu Dhabi, and one user per role. */
export async function seedSample(d: Db, password: string) {
  await createCompany(d, {
    id: 'marwa', name: 'Marwa Coast Trading LLC', trn: '100000000000003',
    // the sample company is set up already: no setup checklist (report step 4)
    setupChecklist: false,
    owner: { email: 'layla@marwacoast.example', name: 'Layla Haddad', password },
    branches: [
      { code: 'DXB', name: 'Dubai', city: 'Dubai', warehouses: [{ code: 'DXB-MAIN', name: 'Dubai Main Warehouse' }, { code: 'DXB-AQZ', name: 'Dubai Al Quoz Store' }] },
      { code: 'SHJ', name: 'Sharjah', city: 'Sharjah', warehouses: [{ code: 'SHJ', name: 'Sharjah Branch Warehouse' }] },
      { code: 'AUH', name: 'Abu Dhabi', city: 'Abu Dhabi', warehouses: [{ code: 'AUH-MUS', name: 'Abu Dhabi Mussafah Warehouse' }] },
    ],
  })
  const hash = await hashPassword(password)
  const users: [string, string, string, string[] | 'all'][] = [
    ['arjun@marwacoast.example', 'Arjun Menon', 'finance', 'all'],
    ['yousuf@marwacoast.example', 'Yousuf Rahman', 'warehouse', ['BR-SHJ']],
    ['aisha@marwacoast.example', 'Aisha Karim', 'sales', ['BR-DXB', 'BR-AUH']],
    ['mariam@marwacoast.example', 'Mariam Saeed', 'hr', 'all'],
  ]
  await withTx(d, async tx => {
    for (const [email, name, role, br] of users) {
      const id = email.split('@')[0]!
      await tx.query(`INSERT INTO app_user (company_id, id, email, name, role_id, all_branches, password_hash) VALUES ('marwa',$1,$2,$3,$4,$5,$6)`,
        [id, email, name, role, br === 'all', hash])
      if (br !== 'all') for (const b of br) await tx.query(`INSERT INTO user_branch VALUES ('marwa',$1,$2)`, [id, b])
    }
    for (const [sku, name, barcode, uom, category, group, cost, price, reorder] of SAMPLE_ITEMS) {
      await ensureListValue(tx, 'marwa', 'item_category', category, category)
      await ensureListValue(tx, 'marwa', 'item_group', group, group, category)
      await tx.query(`INSERT INTO item (company_id, sku, name, barcode, uom, category, item_group, std_cost, sale_price, reorder_level, tax_code)
                      VALUES ('marwa',$1,$2,$3,$4,$5,$6,$7,$8,$9,'SR')`, [sku, name, barcode, uom, category, group, cost, price, reorder])
      await tx.query(`INSERT INTO item_barcode VALUES ('marwa',$1,$2,$3)`, [barcode, sku, uom])
    }
    await ensureListValue(tx, 'marwa', 'city', 'Muscat', 'Muscat', 'OM')
    await ensureListValue(tx, 'marwa', 'city', 'Shenzhen', 'Shenzhen', 'CN')
    let n = 0
    for (const [code, name, contact, phone, email, city, creditDays, stage] of SAMPLE_CUSTOMERS)
      await tx.query(`INSERT INTO party (company_id, id, kind, code, name, contact, phone, email, city, credit_days, stage, address, state, trn) VALUES ('marwa',$1,'customer',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [`c${++n}`, code, name, contact, phone, email, city, creditDays, stage, SAMPLE_CUSTOMER_DETAILS[code]?.[0] ?? '', SAMPLE_CUSTOMER_DETAILS[code]?.[1] ?? '', SAMPLE_CUSTOMER_DETAILS[code]?.[2] || null])
    n = 0
    for (const [code, name, contact, phone, email, city, creditDays, vat, country] of SAMPLE_SUPPLIERS)
      await tx.query(`INSERT INTO party (company_id, id, kind, code, name, contact, phone, email, city, credit_days, vat_treatment, country) VALUES ('marwa',$1,'supplier',$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [`s${++n}`, code, name, contact, phone, email, city, creditDays, vat, country])
    // 26 Dec: a UAE company needs its trade licence expiry; the samples have theirs, a year or so ahead
    await tx.query(`UPDATE party SET trade_licence_expiry = CURRENT_DATE + 400 WHERE company_id='marwa' AND country='AE' AND party_type <> 'individual'`)
    // the demo's price lists and payment terms (as migration 033 adds to an existing sample company); no customer is put on them
    await seedPricing(tx)
    await seedEmployees(tx)
    // New customer and supplier codes continue after the samples.
    await tx.query(`INSERT INTO doc_series (company_id, doc_type, year, prefix, next_no) VALUES ('marwa','CUSTOMER',0,'C',$1), ('marwa','SUPPLIER',0,'S',$2)`,
      [SAMPLE_CUSTOMERS.length + 1, SAMPLE_SUPPLIERS.length + 1])
  })
}

/** Opening stock for the demo story: LED-12 has 84 at Dubai Main and 6 at Sharjah (reorder level 10), nothing in transit. */
export const SAMPLE_OPENING: Record<string, Record<string, number>> = {
  'LED-12': { 'WH-DXB-MAIN': 84, 'WH-SHJ': 6, 'WH-AUH-MUS': 18 },
}
export async function seedOpeningStock(d: Db, date = today()) {
  await withTx(d, async tx => {
    await tx.query(`SELECT set_config('app.company_id', 'marwa', true)`)
    const whs = ['WH-DXB-MAIN', 'WH-DXB-AQZ', 'WH-SHJ', 'WH-AUH-MUS']
    const branchOf: Record<string, string> = { 'WH-DXB-MAIN': 'BR-DXB', 'WH-DXB-AQZ': 'BR-DXB', 'WH-SHJ': 'BR-SHJ', 'WH-AUH-MUS': 'BR-AUH' }
    for (const wh of whs) {
      const id = randomUUID()
      const docNo = await nextDocNo(tx, 'marwa', 'OPN', date)
      await tx.query(`INSERT INTO stock_adjustment (company_id, id, doc_no, doc_date, wh, reason, notes) VALUES ('marwa',$1,$2,$3,$4,'opening','Sample opening stock')`, [id, docNo, date, wh])
      let total = D(0), n = 0
      for (const [sku, , , , , , cost, , reorder] of SAMPLE_ITEMS) {
        const mult: Record<string, number> = { 'WH-DXB-MAIN': 6, 'WH-DXB-AQZ': 2, 'WH-SHJ': 3, 'WH-AUH-MUS': 3 }
        const qty = SAMPLE_OPENING[sku]?.[wh] ?? (SAMPLE_OPENING[sku] ? 0 : Number(reorder) * mult[wh]!)
        if (!qty) continue
        const r = await stockIn(tx, { companyId: 'marwa', userId: null, date, docType: 'OPN', docId: id, docNo }, { sku, wh, qty: D(qty), unitCost: D(cost), kind: 'opening', newStock: true })
        await tx.query(`INSERT INTO stock_adjustment_line VALUES ('marwa',$1,$2,$3,$4,$5)`, [id, ++n, sku, qty, cost])
        total = total.plus(r.value)
      }
      await postJournal(tx, { companyId: 'marwa', userId: null, date, branchId: branchOf[wh]!, sourceType: 'adjustment', sourceId: id, narration: `Opening stock ${docNo}`,
        lines: [{ purpose: 'inventory', debit: total }, { purpose: 'opening', credit: total }] })
    }
  })
}

/** Two price lists (Wholesale 10% and Contractor 5% under standard) and three payment terms for the sample company. */
/** Six sample employees across the three branches, three of them linked to the sample users (Aisha's commission is paid
 *  with payroll). Joining dates are counted back from today, so service and gratuity look the same whenever it is seeded. */
async function seedEmployees(tx: import('./db.js').Tx) {
  const back = (years: number, months = 0) => { const d = new Date(`${today()}T00:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() - years); d.setUTCMonth(d.getUTCMonth() - months); return d.toISOString().slice(0, 10) }
  const ahead = (days: number) => new Date(Date.parse(`${today()}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10)
  const emps: [string, string, string, string, string, string, string, [number, number], number, number, number, number, string, string, string | null, number, string, string][] = [
    ['e1', 'EMP-001', 'Rashid Al Mansoori', 'Emirati', 'Management', 'Operations Manager', 'BR-DXB', [7, 0], 18000, 7000, 2000, 1000, 'National', 'bank', null, 30, '803320101', '10000000000001'],
    ['e2', 'EMP-002', 'Aisha Karim', 'Indian', 'Sales', 'Sales Executive', 'BR-DXB', [3, 0], 6000, 2500, 800, 0, 'Employment', 'bank', 'aisha', 22, '803320101', '10000000000002'],
    ['e3', 'EMP-003', 'Yousuf Rahman', 'Bangladeshi', 'Warehouse', 'Warehouse Supervisor', 'BR-SHJ', [4, 0], 5000, 2000, 600, 0, 'Employment', 'bank', 'yousuf', 18, '802620101', '10000000000003'],
    ['e4', 'EMP-004', 'Sanjay Pillai', 'Indian', 'Warehouse', 'Storekeeper', 'BR-SHJ', [1, 2], 2800, 1000, 400, 0, 'Employment', 'bank', null, 10, '802620101', '10000000000004'],
    ['e5', 'EMP-005', 'Joseph Mathew', 'Indian', 'Logistics', 'Driver', 'BR-AUH', [0, 8], 2200, 800, 0, 300, 'Employment', 'card', null, 6, '740810101', '10000000000005'],
    ['e6', 'EMP-006', 'Mariam Saeed', 'Jordanian', 'HR & Admin', 'HR Officer', 'BR-DXB', [2, 0], 7000, 3000, 800, 0, 'Employment', 'bank', 'mariam', 15, '803320101', '10000000000006'],
  ]
  let i = 0
  for (const [id, no, name, nat, dept, desig, br, [y, m], basic, housing, transport, other, visa, pay, user, leave, routing, labour] of emps) {
    i++
    await tx.query(`INSERT INTO employee (company_id, id, emp_no, name, nationality, department, designation, branch_id, join_date, basic, housing, transport, other, visa_type, visa_expiry, eid_no, eid_expiry,
        passport_no, passport_expiry, labor_card_no, pay_method, bank_name, iban, routing_code, leave_balance, user_id, email, phone)
      VALUES ('marwa',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27)`,
      [id, no, name, nat, dept, desig, br, back(y, m), basic, housing, transport, other, visa, visa === 'National' ? null : ahead(i === 4 ? 20 : 200 + i * 30), `784-19${80 + i}-${String(1234567 + i)}-${i}`, ahead(i === 5 ? 45 : 300 + i * 20),
        `P${String(4400000 + i)}`, ahead(900 + i * 40), labour, pay, pay === 'card' ? 'C3 Pay' : 'Emirates NBD', pay === 'card' ? '' : `AE07033${String(1234567890123456 + i).padStart(16, '0')}`, routing, leave, user,
        `${name.split(' ')[0]!.toLowerCase()}@marwacoast.example`, `+971 50 555 01${String(i).padStart(2, '0')}`])
  }
  await tx.query(`INSERT INTO doc_series (company_id, doc_type, year, prefix, next_no) VALUES ('marwa','EMPLOYEE',0,'EMP',$1)`, [emps.length + 1])
}

async function seedPricing(tx: import('./db.js').Tx) {
  for (const [id, name, note, f] of [['pl-wholesale', 'Wholesale', 'Distributors and resellers: 10% under standard', '0.90'], ['pl-contractor', 'Contractor', 'Fit-out and MEP contractors: 5% under standard', '0.95']] as const) {
    await tx.query(`INSERT INTO price_list (company_id, id, name, note) VALUES ('marwa',$1,$2,$3)`, [id, name, note])
    await tx.query(`INSERT INTO price_list_price (company_id, list_id, sku, price) SELECT company_id, $1, sku, round(sale_price * $2::numeric, 2) FROM item WHERE company_id='marwa' AND sale_price > 0`, [id, f])
  }
  const terms: [string, string, { label: string; pct: string; days: number }[]][] = [
    ['pt-net30', 'Net 30', [{ label: 'Full amount', pct: '100', days: 30 }]],
    ['pt-contract', 'Contract 40 / 50 / 10 retention', [{ label: 'On invoice', pct: '40', days: 0 }, { label: 'Second payment', pct: '50', days: 60 }, { label: 'Retention', pct: '10', days: 180 }]],
    ['pt-supplier5050', 'Supplier 50 / 50', [{ label: 'First half', pct: '50', days: 15 }, { label: 'Second half', pct: '50', days: 60 }]],
  ]
  for (const [id, name, lines] of terms) await tx.query(`INSERT INTO payment_terms (company_id, id, name, lines) VALUES ('marwa',$1,$2,$3)`, [id, name, JSON.stringify(lines)])
}
