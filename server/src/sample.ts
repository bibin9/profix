import { withTx, type Db } from './db.js'
import { createCompany } from './company.js'
import { hashPassword } from './password.js'

/** Fictional Marwa Coast Trading LLC with Dubai (two warehouses), Sharjah and Abu Dhabi, and one user per role. */
export async function seedSample(d: Db, password: string) {
  await createCompany(d, {
    id: 'marwa', name: 'Marwa Coast Trading LLC', trn: '100000000000003',
    owner: { email: 'layla@marwacoast.example', name: 'Layla Haddad', password },
    branches: [
      { code: 'DXB', name: 'Dubai', city: 'Dubai', warehouses: [{ code: 'DXB-MAIN', name: 'Dubai Main Warehouse' }, { code: 'DXB-JAFZA', name: 'Jebel Ali Warehouse' }] },
      { code: 'SHJ', name: 'Sharjah', city: 'Sharjah', warehouses: [{ code: 'SHJ-BR', name: 'Sharjah Branch Warehouse' }] },
      { code: 'AUH', name: 'Abu Dhabi', city: 'Abu Dhabi', warehouses: [{ code: 'AUH-BR', name: 'Abu Dhabi Branch Warehouse' }] },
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
  })
}
