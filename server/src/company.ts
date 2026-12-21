import { randomUUID } from 'node:crypto'
import { withTx, type Db, type Tx } from './db.js'
import { defaultRoles } from './access.js'
import { hashPassword, passwordProblem } from './password.js'
import { audit } from './audit.js'
import { DEFAULT_UOMS, DEFAULT_TAX_CODES, DEFAULT_ACCOUNTS } from './defaults.js'
import { DEFAULT_LIST_VALUES, ensureListValue } from './lists.js'
import { currencyName, ensureCurrencyDetail } from './fx.js'

export interface NewCompany {
  id: string; name: string; trn?: string; groupId?: string
  /** The currency the books are kept in (ISO code); AED when left out. */
  baseCurrency?: string
  /** Report step 4: a new company starts with the setup checklist on its Owner's Home. The sample company does not. */
  setupChecklist?: boolean
  owner: { email: string; name: string; password: string; passwordHash?: string }
  branches?: { code: string; name: string; city: string; warehouses: { code: string; name: string }[] }[]
}

/** Create a company with the default roles, its first Owner, and optional branches and warehouses. */
export async function createCompany(db: Db, c: NewCompany): Promise<{ ownerId: string }> {
  const problem = passwordProblem(c.owner.password)
  if (problem) throw new Error(problem)
  const ownerId = randomUUID()
  await withTx(db, async tx => {
    await tx.query('INSERT INTO company (id, name, trn, group_id, base_currency) VALUES ($1,$2,$3,$4,$5)', [c.id, c.name, c.trn ?? null, c.groupId ?? c.id, c.baseCurrency ?? 'AED'])
    await seedCompany(tx, c, ownerId)
  })
  return { ownerId }
}

/** Everything a new company starts with, after its company row: roles, its first Owner, units, tax codes,
 *  accounts, list values, and the branches and warehouses given. */
async function seedCompany(tx: Tx, c: NewCompany, ownerId: string) {
  for (const r of defaultRoles())
    await tx.query('INSERT INTO role (company_id, id, name, description, locked, perms) VALUES ($1,$2,$3,$4,$5,$6)',
      [c.id, r.id, r.name, r.description, r.locked ?? false, JSON.stringify(r.perms)])
  await tx.query(`INSERT INTO app_user (company_id, id, email, name, role_id, all_branches, password_hash) VALUES ($1,$2,$3,$4,'owner',true,$5)`,
    [c.id, ownerId, c.owner.email.toLowerCase(), c.owner.name, c.owner.passwordHash ?? await hashPassword(c.owner.password)])
  for (const [code, name, decimals] of DEFAULT_UOMS)
    await tx.query('INSERT INTO uom (company_id, code, name, decimals) VALUES ($1,$2,$3,$4)', [c.id, code, name, decimals])
  for (const [code, name, rate, kind] of DEFAULT_TAX_CODES)
    await tx.query('INSERT INTO tax_code (company_id, code, name, rate, kind) VALUES ($1,$2,$3,$4,$5)', [c.id, code, name, rate, kind])
  for (const a of DEFAULT_ACCOUNTS)
    await tx.query('INSERT INTO account (company_id, code, name, type, bank, system, purpose) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [c.id, a.code, a.name, a.type, a.bank ?? false, !!a.purpose, a.purpose ?? null])
  // the main bank ledger account gets its bank master, to fill in the IBAN and the rest
  const base = c.baseCurrency ?? 'AED'
  for (const a of DEFAULT_ACCOUNTS.filter(x => x.purpose === 'bank'))
    await tx.query('INSERT INTO bank_account (company_id, id, account, bank_name, account_name, currency) VALUES ($1,$2,$3,$4,$4,$5)', [c.id, `BA-${a.code}`, a.code, a.name, base])
  for (const [list, code, name, parent] of DEFAULT_LIST_VALUES) await ensureListValue(tx, c.id, list, code, name, parent)
  // titles in their usual order, Mr first (round 3, 13 Dec)
  await tx.query(`UPDATE list_value SET sort=array_position(ARRAY['Mr','Mrs','Ms','Miss','Dr','Eng'], code) WHERE company_id=$1 AND list='title' AND sort=0`, [c.id])
  // the base currency is always in the Currencies list, even one the defaults do not carry
  await ensureListValue(tx, c.id, 'currency', base, currencyName(base))
  // MC-02: symbol and decimal places for each currency the company starts with
  for (const code of new Set([base, ...DEFAULT_LIST_VALUES.filter(v => v[0] === 'currency').map(v => v[1])])) await ensureCurrencyDetail(tx, c.id, code)
  for (const b of c.branches ?? []) {
    const bid = `BR-${b.code}`
    await tx.query('INSERT INTO branch (company_id, id, code, name, city) VALUES ($1,$2,$3,$4,$5)', [c.id, bid, b.code, b.name, b.city])
    await tx.query('INSERT INTO list_value (company_id, list, code, name) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [c.id, 'cost_centre', b.code.toUpperCase(), b.name])
    for (const w of b.warehouses)
      await tx.query('INSERT INTO warehouse (company_id, id, code, name, branch_id) VALUES ($1,$2,$3,$4,$5)', [c.id, `WH-${w.code}`, w.code, w.name, bid])
  }
  if (c.setupChecklist !== false) await tx.query(`INSERT INTO setup_checklist (company_id) VALUES ($1) ON CONFLICT DO NOTHING`, [c.id])
    await audit(tx, { companyId: c.id, userId: null }, 'create', 'company', c.id, null, { name: c.name }, undefined)
}

/** An Owner adds a sister company to their group, from the screens. The company row is written by the
 *  company_create database function (which checks the session is an active Owner's); the rest runs in the
 *  same transaction, scoped to the new company. The new company has its own books and its own first Owner. */
export async function createGroupCompany(db: Db, tokenHash: string, c: NewCompany): Promise<{ ownerId: string; groupId: string }> {
  const problem = c.owner.passwordHash ? null : passwordProblem(c.owner.password)
  if (problem) throw new Error(problem)
  const ownerId = randomUUID()
  const groupId = await withTx(db, async tx => {
    const g = await tx.query<{ g: string }>('SELECT company_create($1,$2,$3,$4) AS g', [tokenHash, c.id, c.name, c.trn ?? null])
    await tx.query(`SELECT set_config('app.company_id', $1, true)`, [c.id])
    if (c.baseCurrency && c.baseCurrency !== 'AED') await tx.query('UPDATE company SET base_currency=$2 WHERE id=$1', [c.id, c.baseCurrency])
    await seedCompany(tx, c, ownerId)
    return g.rows[0]!.g
  })
  return { ownerId, groupId }
}
