import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany } from '../db.js'
import { me } from '../app.js'
import { isCustomPeriod } from '../../../src/lib/customPeriod.js'

/* The personal Home dashboard layout (home redesign 10 Dec): saved per company and per signed-in user, so it follows the
   user to any browser. Only the layout is kept (which cards and widgets, order, size, chart type, colour, breakdown and
   period); the figures are always worked out from the books with the user's own permissions, so nothing here can widen
   what a role sees. A user reads and writes only their own row; there is no way to read another user's layout. */
const id = z.string().trim().min(1).max(40).regex(/^[a-z0-9-]+$/i)
const Theme = z.enum(['auto', 'teal', 'violet', 'blue', 'navy', 'amber'])
const Widget = z.object({
  id, kind: id, size: z.enum(['s', 'm', 'l', 'xl']).default('m'), viz: z.enum(['line', 'combo', 'bar', 'donut', 'table', 'list']).optional(),
  theme: Theme.default('auto'), dim: id.optional(), measure: z.enum(['net', 'gp']).optional(), top: z.number().int().min(3).max(20).optional(),
  hidden: z.boolean().optional(),
}).strict()
const Kpi = z.object({ id, theme: Theme.optional(), hidden: z.boolean().optional() }).strict()
export const HomeLayout = z.object({
  v: z.literal(1),
  starter: z.enum(['owner', 'finance', 'sales', 'warehouse', 'hr']),
  // 31 Dec: or two dates of the user's own
  period: z.enum(['30d', 'mtd', 'last-month', 'qtd', 'ytd', '90d', '12m']).or(z.string().refine(isCustomPeriod, 'Choose a period, or a From and To date.')).default('30d'),
  kpis: z.array(Kpi).max(16),
  widgets: z.array(Widget).max(24),
}).strict()

export async function homeRoutes(app: FastifyInstance) {
  const db = app.db
  app.get('/me/home-layout', async req => {
    const p = me(req)
    const r = await withCompany(db, p.companyId, tx => tx.query<{ layout: unknown; updated: string }>(
      `SELECT layout, to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated FROM user_home_layout WHERE company_id=$1 AND user_id=$2`, [p.companyId, p.userId]))
    const row = r.rows[0]
    // a layout saved by an older build that no longer reads as one is treated as no layout: Home falls back to the role's default
    const ok = row ? HomeLayout.safeParse(row.layout) : null
    return { layout: ok?.success ? ok.data : null, updated: row?.updated ?? null }
  })
  app.put('/me/home-layout', async req => {
    const p = me(req)
    const layout = HomeLayout.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const r = await tx.query<{ updated: string }>(`INSERT INTO user_home_layout (company_id, user_id, layout) VALUES ($1,$2,$3)
        ON CONFLICT (company_id, user_id) DO UPDATE SET layout=$3, updated_at=now()
        RETURNING to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated`, [p.companyId, p.userId, JSON.stringify(layout)])
      return { layout, updated: r.rows[0]!.updated }
    })
  })
  // back to the role's default layout: the saved row goes, nothing else changes
  app.delete('/me/home-layout', async req => {
    const p = me(req)
    await withCompany(db, p.companyId, tx => tx.query('DELETE FROM user_home_layout WHERE company_id=$1 AND user_id=$2', [p.companyId, p.userId]))
    return { layout: null, updated: null }
  })
}
