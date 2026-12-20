import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany } from '../db.js'
import { badRequest } from '../access.js'
import { me } from '../app.js'

/*
 * Per-person settings (20 Dec, from the ServiceDesk screens the user shared): display choices, the columns and their order
 * on each list, saved report views and the person's own dashboards. Each person reads and writes only their own; nothing
 * here changes a record, a report or a permission, so any signed-in person may use it.
 * The value is sent as JSON text, so the server's figure checks (which read numbers under names like "total") never
 * mistake a column list or a dashboard for a document.
 */
export const SETTING_KEY = /^[a-z][a-z0-9-]{0,30}(\.[a-z0-9-]{1,60})?$/
const MAX_BYTES = 256 * 1024
const MAX_KEYS = 400

export async function userSettingRoutes(app: FastifyInstance) {
  const db = app.db

  /** Everything this person has kept, as { key: value }. */
  app.get('/me/settings', async req => {
    const p = me(req)
    return withCompany(db, p.companyId, async tx => {
      const r = await tx.query<{ key: string; value: unknown }>('SELECT key, value FROM user_setting WHERE company_id=$1 AND user_id=$2 ORDER BY key', [p.companyId, p.userId])
      return Object.fromEntries(r.rows.map(x => [x.key, x.value]))
    })
  })

  /** Keep one setting; json null takes it away (back to the standard). */
  app.put('/me/settings/:key', async req => {
    const p = me(req)
    const { key } = z.object({ key: z.string() }).parse(req.params)
    if (!SETTING_KEY.test(key)) throw badRequest('That is not a setting name.')
    const { json } = z.object({ json: z.string().max(MAX_BYTES, 'That setting is too large to keep.') }).parse(req.body)
    let value: unknown
    try { value = JSON.parse(json) } catch { throw badRequest('That setting could not be read.') }
    return withCompany(db, p.companyId, async tx => {
      if (value === null) {
        await tx.query('DELETE FROM user_setting WHERE company_id=$1 AND user_id=$2 AND key=$3', [p.companyId, p.userId, key])
        return { ok: true, key, removed: true }
      }
      const n = await tx.query<{ n: string }>('SELECT count(*) AS n FROM user_setting WHERE company_id=$1 AND user_id=$2 AND key<>$3', [p.companyId, p.userId, key])
      if (Number(n.rows[0]?.n ?? 0) >= MAX_KEYS) throw badRequest('Too many settings are kept for this person.')
      await tx.query(`INSERT INTO user_setting (company_id, user_id, key, value, updated_at) VALUES ($1, $2, $3, $4::jsonb, now())
        ON CONFLICT (company_id, user_id, key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()`, [p.companyId, p.userId, key, JSON.stringify(value)])
      return { ok: true, key }
    })
  })
}
