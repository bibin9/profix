import { withTx, type Db } from './db.js'
import { randomUUID } from 'node:crypto'
import { D } from './money.js'
import { stockIn, today } from './stock.js'
import { postJournal } from './ledger.js'
import { nextDocNo } from './numbering.js'
import { createCompany } from './company.js'
import { hashPassword } from './password.js'
import { ensureListValue } from './lists.js'
import { SAMPLE_ITEMS, SAMPLE_CUSTOMERS, SAMPLE_SUPPLIERS } from './sample-data.js'

/** Fictional Marwa Coast Trading LLC with Dubai (two warehouses), Sharjah and Abu Dhabi, and one user per role. */
export async function seedSample(d: Db, password: string) {
  await createCompany(d, {
    id: 'marwa', name: 'Marwa Coast Trading LLC', trn: '100000000000003',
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
      await tx.query(`INSERT INTO party (company_id, id, kind, code, name, contact, phone, email, city, credit_days, stage) VALUES ('marwa',$1,'customer',$2,$3,$4,$5,$6,$7,$8,$9)`,
        [`c${++n}`, code, name, contact, phone, email, city, creditDays, stage])
    n = 0
    for (const [code, name, contact, phone, email, city, creditDays, vat, country] of SAMPLE_SUPPLIERS)
      await tx.query(`INSERT INTO party (company_id, id, kind, code, name, contact, phone, email, city, credit_days, vat_treatment, country) VALUES ('marwa',$1,'supplier',$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [`s${++n}`, code, name, contact, phone, email, city, creditDays, vat, country])
    // the demo's price lists and payment terms (as migration 033 adds to an existing sample company); no customer is put on them
    await seedPricing(tx)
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
