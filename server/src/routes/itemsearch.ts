import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany } from '../db.js'
import { badRequest, can, forbidden, type Principal } from '../access.js'
import { me } from '../app.js'
import { matchRows, searchItems, supplierPrices } from '../itemSearch.js'

/* The item picker on every document (BRD v1.2, BR-22 to BR-25, BR-64): search, filters, and pasted rows, on the server. */

/** Purchase prices are cost: purchasing and finance only (the same rule as the price history). */
export const seesPurchasePrices = (p: Principal) => can(p, 'procurement', 'view') || can(p, 'finance', 'view')
const canPick = (p: Principal) => can(p, 'inventory', 'view') || can(p, 'sales', 'view') || can(p, 'procurement', 'view')
const Ctx = z.enum(['sell', 'buy', 'stock']).default('sell')

const SearchIn = z.object({
  q: z.string().max(200).optional(),
  ctx: Ctx,
  brands: z.array(z.string().trim().min(1).max(80)).max(40).optional(),
  cat: z.string().trim().max(40).nullish(),
  attrs: z.record(z.string().trim().min(1).max(60), z.array(z.string().trim().max(200)).max(40)).optional(),
  wh: z.string().trim().max(40).nullish(),
  limit: z.number().int().min(1).max(100).default(25),
  offset: z.number().int().min(0).max(1_000_000).default(0),
})
const MatchIn = z.object({
  ctx: Ctx,
  rows: z.array(z.object({ code: z.string().max(200), qty: z.number().min(0).max(1e9).optional(), uom: z.string().max(20).optional() })).min(1).max(500),
})

export async function itemSearchRoutes(app: FastifyInstance) {
  const db = app.db

  /** Search items for a document: ?s={ q, ctx, brands, cat, attrs, wh, limit, offset } → { total, items, facets }.
   *  A GET, as it changes nothing (a POST would be kept as a save by the save-once guard). */
  app.get('/item-search', async req => {
    const p = me(req)
    if (!canPick(p)) throw forbidden()
    const raw = (req.query as { s?: string }).s
    let parsed: unknown = {}
    try { parsed = raw ? JSON.parse(raw) : {} } catch { throw badRequest('The search could not be read.') }
    const b = SearchIn.parse(parsed)
    return withCompany(db, p.companyId, tx => searchItems(tx, p, b))
  })

  /** Rows pasted from a spreadsheet: which item each one is, or why it was not matched. */
  app.post('/item-search/match', async req => {
    const p = me(req)
    if (!canPick(p)) throw forbidden()
    const b = MatchIn.parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => ({ rows: await matchRows(tx, p, b.ctx, b.rows) }))
  })

  /** Who each item was bought from and the prices paid (?skus=A,B,… up to 100: one call for the picker's page). */
  app.get('/item-search/suppliers', async req => {
    const p = me(req)
    if (!seesPurchasePrices(p)) throw forbidden('Your role cannot see purchase prices.')
    const raw = z.object({ skus: z.string().max(8000) }).parse(req.query ?? {}).skus
    const skus = [...new Set(raw.split(',').map(s => s.trim().toUpperCase()).filter(Boolean))]
    if (skus.length > 100) throw badRequest('Ask for at most 100 items at a time.')
    return withCompany(db, p.companyId, async tx => ({ items: await supplierPrices(tx, p, skus) }))
  })
}
