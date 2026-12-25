import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany, cq } from '../db.js'
import { audit } from '../audit.js'
import { requirePerm, requireBranch, notFound, canBranch } from '../access.js'
import { me } from '../app.js'
import { checkFields } from '../masterFields.js'

const code = z.string().trim().min(1).max(20).regex(/^[A-Za-z0-9-]+$/, 'Letters, digits and dashes only')
const BranchIn = z.object({ code, name: z.string().trim().min(1).max(120), city: z.string().trim().max(80).default('') })
const WarehouseIn = z.object({ code, name: z.string().trim().min(1).max(120), branchId: z.string().min(1) })

export async function orgRoutes(app: FastifyInstance) {
  const db = app.db

  /** Branches the user may see, each with its warehouses. */
  app.get('/branches', async req => {
    const p = me(req)
    const b = await cq<{ id: string; code: string; name: string; city: string; active: boolean }>(db, p.companyId, 
      'SELECT id, code, name, city, active FROM branch WHERE company_id=$1 ORDER BY code', [p.companyId])
    const w = await cq<{ id: string; code: string; name: string; branch_id: string; active: boolean }>(db, p.companyId, 
      'SELECT id, code, name, branch_id, active FROM warehouse WHERE company_id=$1 ORDER BY code', [p.companyId])
    return b.rows.filter(x => canBranch(p, x.id)).map(x => ({
      ...x, warehouses: w.rows.filter(y => y.branch_id === x.id).map(({ branch_id, ...y }) => ({ ...y, branchId: branch_id })),
    }))
  })

  app.post('/branches', async req => {
    const p = me(req)
    requirePerm(p, 'branches', 'create')
    const body = BranchIn.parse(req.body)
    checkFields(body, null, { name: 'name' })
    const id = `BR-${body.code.toUpperCase()}`
    return withCompany(db, p.companyId, async tx => {
      await tx.query('INSERT INTO branch (company_id, id, code, name, city) VALUES ($1,$2,$3,$4,$5)', [p.companyId, id, body.code.toUpperCase(), body.name, body.city])
      // each branch is a cost centre of its own
      await tx.query('INSERT INTO list_value (company_id, list, code, name) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [p.companyId, 'cost_centre', body.code.toUpperCase(), body.name])
      await audit(tx, p, 'create', 'branch', id, null, body, req.ip)
      return { id }
    })
  })

  app.patch('/branches/:id', async req => {
    const p = me(req)
    requirePerm(p, 'branches', 'create')
    const { id } = req.params as { id: string }
    const body = z.object({ name: BranchIn.shape.name.optional(), city: z.string().trim().max(80).optional(), active: z.boolean().optional() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const cur = await tx.query('SELECT name, city, active FROM branch WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])
      if (!cur.rows[0]) throw notFound('Branch')
      requireBranch(p, id)
      checkFields(body, cur.rows[0], { name: 'name' })
      const next = { ...cur.rows[0], ...body }
      await tx.query('UPDATE branch SET name=$3, city=$4, active=$5 WHERE company_id=$1 AND id=$2', [p.companyId, id, next.name, next.city, next.active])
      // its cost centre follows the new name, unless someone gave the cost centre a name of its own
      if (next.name !== cur.rows[0].name) await tx.query(`UPDATE list_value v SET name=$3 FROM branch b WHERE b.company_id=$1 AND b.id=$2 AND v.company_id=b.company_id AND v.list='cost_centre' AND v.code=upper(b.code) AND v.name=$4`, [p.companyId, id, next.name, cur.rows[0].name])
      await audit(tx, p, 'update', 'branch', id, cur.rows[0], next, req.ip)
      return { ok: true }
    })
  })

  app.post('/warehouses', async req => {
    const p = me(req)
    requirePerm(p, 'branches', 'create')
    const body = WarehouseIn.parse(req.body)
    checkFields(body, null, { name: 'name' })
    const id = `WH-${body.code.toUpperCase()}`
    return withCompany(db, p.companyId, async tx => {
      await tx.query('INSERT INTO warehouse (company_id, id, code, name, branch_id) VALUES ($1,$2,$3,$4,$5)', [p.companyId, id, body.code.toUpperCase(), body.name, body.branchId])
      await audit(tx, p, 'create', 'warehouse', id, null, body, req.ip)
      return { id }
    })
  })

  /** A warehouse is renamed. Its code and branch stay: the stock and the postings already made carry them. */
  app.patch('/warehouses/:id', async req => {
    const p = me(req)
    requirePerm(p, 'branches', 'create')
    const { id } = req.params as { id: string }
    const body = WarehouseIn.pick({ name: true }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const cur = (await tx.query<{ name: string; branch_id: string }>('SELECT name, branch_id FROM warehouse WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])).rows[0]
      if (!cur) throw notFound('Warehouse')
      requireBranch(p, cur.branch_id)
      checkFields(body, cur, { name: 'name' })
      await tx.query('UPDATE warehouse SET name=$3 WHERE company_id=$1 AND id=$2', [p.companyId, id, body.name])
      await audit(tx, p, 'update', 'warehouse', id, { name: cur.name }, body, req.ip)
      return { ok: true }
    })
  })
}
