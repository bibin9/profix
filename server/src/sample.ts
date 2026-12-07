import { withTx, type Db } from './db.js'
import { createCompany } from './company.js'
import { hashPassword } from './password.js'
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
      await tx.query(`INSERT INTO item (company_id, sku, name, barcode, uom, category, item_group, std_cost, sale_price, reorder_level, tax_code)
                      VALUES ('marwa',$1,$2,$3,$4,$5,$6,$7,$8,$9,'SR')`, [sku, name, barcode, uom, category, group, cost, price, reorder])
      await tx.query(`INSERT INTO item_barcode VALUES ('marwa',$1,$2,$3)`, [barcode, sku, uom])
    }
    let n = 0
    for (const [code, name, contact, phone, email, city, creditDays, stage] of SAMPLE_CUSTOMERS)
      await tx.query(`INSERT INTO party (company_id, id, kind, code, name, contact, phone, email, city, credit_days, stage) VALUES ('marwa',$1,'customer',$2,$3,$4,$5,$6,$7,$8,$9)`,
        [`c${++n}`, code, name, contact, phone, email, city, creditDays, stage])
    n = 0
    for (const [code, name, contact, phone, email, city, creditDays, vat, country] of SAMPLE_SUPPLIERS)
      await tx.query(`INSERT INTO party (company_id, id, kind, code, name, contact, phone, email, city, credit_days, vat_treatment, country) VALUES ('marwa',$1,'supplier',$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [`s${++n}`, code, name, contact, phone, email, city, creditDays, vat, country])
    // New customer and supplier codes continue after the samples.
    await tx.query(`INSERT INTO doc_series (company_id, doc_type, year, prefix, next_no) VALUES ('marwa','CUSTOMER',0,'C',$1), ('marwa','SUPPLIER',0,'S',$2)`,
      [SAMPLE_CUSTOMERS.length + 1, SAMPLE_SUPPLIERS.length + 1])
  })
}
