import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany } from '../db.js'
import { me } from '../app.js'
import { changesSince } from '../changes.js'

/** What the running version is: lists read from another version may have another shape, so the screens read them all again. */
const VERSION = (process.env.RAILWAY_GIT_COMMIT_SHA ?? process.env.GIT_SHA ?? 'dev').slice(0, 12)

export async function bookRoutes(app: FastifyInstance) {
  /** The tables of this company changed since the screens' last read, so they read again only the lists made from them. */
  app.get('/books/changes', async req => {
    const p = me(req)
    const q = z.object({ since: z.string().regex(/^\d{1,20}$/).optional() }).parse(req.query)
    return withCompany(app.db, p.companyId, async tx => ({ version: VERSION, ...await changesSince(tx, p.companyId, q.since ?? null) }))
  })
}
