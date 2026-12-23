import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { forbidden, notFound, conflict, can, type Principal } from '../access.js'
import { canAddTo } from '../lists.js'
import { me } from '../app.js'
import { payableAccountOk } from './purchase.js'
import { checkFields } from '../masterFields.js'

/* Landed cost charge types (client, 21 Dec: "Landed cost charge can be configurable and account mapping?"). The types
   are the landed_charge value list (Freight, Customs duty…); each may also name the account it is owed on, for a charge
   paid through someone other than a supplier billing it (duty through the clearing agent: Customs duty payable), and
   whether it carries VAT by default. A type with no account is billed to the charge's supplier on Accounts Payable. */

const seesTypes = (p: Principal) => can(p, 'procurement', 'view') || can(p, 'finance', 'view')
const TypeIn = z.object({
  name: z.string().trim().min(1, 'Name the charge type.').max(80),
  payableAccount: z.string().trim().max(20).nullish(),
  vatDefault: z.boolean().default(false),
})
async function readTypes(tx: Tx, companyId: string, code?: string) {
  return (await tx.query<{ code: string; name: string; active: boolean; version: number; payableAccount: string | null; payableAccountName: string | null; vatDefault: boolean }>(
    `SELECT v.code, v.name, v.active, v.version, s.payable_account AS "payableAccount", a.name AS "payableAccountName", COALESCE(s.vat_default, false) AS "vatDefault"
       FROM list_value v LEFT JOIN landed_charge_setting s ON s.company_id = v.company_id AND s.code = v.code
       LEFT JOIN account a ON a.company_id = v.company_id AND a.code = s.payable_account
      WHERE v.company_id = $1 AND v.list = 'landed_charge' AND ($2::text IS NULL OR v.code = $2)
      ORDER BY v.sort, lower(v.name)`, [companyId, code ?? null])).rows
}
async function saveSetting(tx: Tx, companyId: string, code: string, payableAccount: string | null, vatDefault: boolean) {
  await tx.query(`INSERT INTO landed_charge_setting (company_id, code, payable_account, vat_default) VALUES ($1,$2,$3,$4)
                  ON CONFLICT (company_id, code) DO UPDATE SET payable_account = EXCLUDED.payable_account, vat_default = EXCLUDED.vat_default, updated_at = now()`,
    [companyId, code, payableAccount, vatDefault])
}

export async function landedChargeRoutes(app: FastifyInstance) {
  const db = app.db

  /** Every charge type with its account and VAT default, and whether this user may add or change them. */
  app.get('/landed-charge-types', async req => {
    const p = me(req)
    if (!seesTypes(p)) throw forbidden()
    return withCompany(db, p.companyId, async tx => ({ canEdit: canAddTo(p, 'landed_charge'), rows: await readTypes(tx, p.companyId) }))
  })

  /** A new charge type, from the master or from the "+ New" popup on a goods receipt: every field of the master. */
  app.post('/landed-charge-types', async req => {
    const p = me(req)
    if (!canAddTo(p, 'landed_charge')) throw forbidden('Your role cannot add landed cost charge types.')
    const b = TypeIn.parse(req.body ?? {})
    checkFields(b, null, { name: 'name' })
    return withCompany(db, p.companyId, async tx => {
      const account = b.payableAccount ? (await payableAccountOk(tx, p.companyId, b.payableAccount)).code : null
      const dup = await tx.query(`SELECT 1 FROM list_value WHERE company_id=$1 AND list='landed_charge' AND (lower(code)=lower($2) OR lower(name)=lower($2))`, [p.companyId, b.name])
      if (dup.rowCount) throw conflict(`${b.name} is already a landed cost charge type.`)
      const sort = (await tx.query<{ n: number }>(`SELECT COALESCE(max(sort), 0)::int + 1 AS n FROM list_value WHERE company_id=$1 AND list='landed_charge'`, [p.companyId])).rows[0]!.n
      await tx.query(`INSERT INTO list_value (company_id, list, code, name, parent, sort) VALUES ($1,'landed_charge',$2,$2,NULL,$3)`, [p.companyId, b.name, sort])
      await saveSetting(tx, p.companyId, b.name, account, b.vatDefault)
      await audit(tx, p, 'create', 'list:landed_charge', b.name, null, { name: b.name, payableAccount: account, vatDefault: b.vatDefault }, req.ip)
      return (await readTypes(tx, p.companyId, b.name))[0]
    })
  })

  /** Rename, change its account or VAT default, or switch it off. The code never changes, so charges already posted keep it. */
  app.put('/landed-charge-types/:code', async req => {
    const p = me(req)
    if (!canAddTo(p, 'landed_charge')) throw forbidden('Your role cannot change landed cost charge types.')
    const { code } = req.params as { code: string }
    const b = TypeIn.extend({ active: z.boolean().default(true), version: z.number().int().positive() }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => {
      const before = (await readTypes(tx, p.companyId, code))[0]
      if (!before) throw notFound('Charge type')
      checkFields(b, before, { name: 'name' })
      const account = b.payableAccount ? (await payableAccountOk(tx, p.companyId, b.payableAccount)).code : null
      const dup = await tx.query(`SELECT 1 FROM list_value WHERE company_id=$1 AND list='landed_charge' AND lower(name)=lower($2) AND code<>$3`, [p.companyId, b.name, code])
      if (dup.rowCount) throw conflict(`${b.name} is already a landed cost charge type.`)
      const r = await tx.query(`UPDATE list_value SET name=$3, active=$4, version=version+1 WHERE company_id=$1 AND list='landed_charge' AND code=$2 AND version=$5`,
        [p.companyId, code, b.name, b.active, b.version])
      if (!r.rowCount) throw conflict('Someone else saved this charge type after you opened it. Reload and try again.')
      await saveSetting(tx, p.companyId, code, account, b.vatDefault)
      await audit(tx, p, 'update', 'list:landed_charge', code, before, { name: b.name, payableAccount: account, vatDefault: b.vatDefault, active: b.active }, req.ip)
      return (await readTypes(tx, p.companyId, code))[0]
    })
  })
}
