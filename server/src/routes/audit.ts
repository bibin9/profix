import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { cq } from '../db.js'
import { requirePerm } from '../access.js'
import { me } from '../app.js'

export async function auditRoutes(app: FastifyInstance) {
  const db = app.db
  app.get('/audit', async req => {
    const p = me(req)
    requirePerm(p, 'settings', 'view')
    const q = z.object({ entity: z.string().optional(), entityId: z.string().optional(), limit: z.coerce.number().int().min(1).max(500).default(100) }).parse(req.query)
    const r = await cq(db, p.companyId, 
      `SELECT a.id, a.at, a.action, a.entity, a.entity_id AS "entityId", a.before, a.after, u.name AS "userName"
         FROM audit_log a LEFT JOIN app_user u ON u.company_id=a.company_id AND u.id=a.user_id
        WHERE a.company_id=$1 AND ($2::text IS NULL OR a.entity=$2) AND ($3::text IS NULL OR a.entity_id=$3)
        ORDER BY a.id DESC LIMIT $4`, [p.companyId, q.entity ?? null, q.entityId ?? null, q.limit])
    return r.rows
  })
}
