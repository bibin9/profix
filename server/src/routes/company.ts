import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany } from '../db.js'
import { audit } from '../audit.js'
import { requirePerm, notFound, conflict, forbidden, badRequest } from '../access.js'
import { me } from '../app.js'
import { createGroupCompany } from '../company.js'
import { passwordProblem, sha256 } from '../password.js'
import { SESSION_COOKIE } from '../session.js'
import { today, valuationName } from '../stock.js'

/** A logo is a data URI of an image, or an https URL; anything else is refused, because a printed document
 *  goes outside the business and a src the browser fetches must be one the company chose. About 400 KB at most. */
export const LOGO_MAX = 560_000
const logo = z.string().trim().max(LOGO_MAX, 'Keep the logo under 400 KB.').refine(
  v => v === '' || /^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(v) || /^https:\/\/[^\s"'<>]+$/i.test(v),
  'The logo must be a PNG, JPEG, GIF, WebP or SVG image, or an https link.')
const text = (max: number) => z.string().trim().max(max)

const CompanyIn = z.object({
  version: z.number().int(),
  name: text(120).min(1), legalName: text(200).default(''), trn: text(20).default(''),
  address: text(300).default(''), phone: text(40).default(''), email: text(120).default(''),
  logoUrl: logo.default(''),
})
const NewCompanyIn = z.object({
  name: text(120).min(2), trn: text(20).default(''),
  owner: z.object({ name: text(120).min(1), email: z.string().trim().email().max(200), password: z.string().min(1).max(200) }),
  branch: z.object({ code: z.string().trim().min(1).max(10).regex(/^[A-Za-z0-9-]+$/), name: text(120).min(1), city: text(80).default('') }).optional(),
})
const slug = (s: string) => s.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/^(\d)/, 'c-$1').slice(0, 28) || 'company'

type Row = { id: string; name: string; legal_name: string | null; trn: string | null; address: string | null; phone: string | null; email: string | null; logo_url: string | null; base_currency: string; country: string; group_id: string; version: number; valuation: 'average' | 'fifo'; valuation_from: Date | string | null }
const out = (r: Row) => ({ id: r.id, name: r.name, legalName: r.legal_name ?? '', trn: r.trn ?? '', address: r.address ?? '', phone: r.phone ?? '', email: r.email ?? '',
  logoUrl: r.logo_url ?? '', baseCurrency: r.base_currency, country: r.country, groupId: r.group_id, version: r.version,
  valuation: r.valuation, valuationFrom: r.valuation_from ? ymd(r.valuation_from) : null })
const ymd = (v: Date | string) => (typeof v === 'string' ? v.slice(0, 10) : new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(v))

export async function companyRoutes(app: FastifyInstance) {
  const db = app.db

  /** The signed-in company's profile and letterhead. */
  app.get('/company', async req => {
    const p = me(req)
    const r = await withCompany(db, p.companyId, tx => tx.query<Row>('SELECT * FROM company WHERE id=$1', [p.companyId]))
    if (!r.rows[0]) throw notFound('Company')
    return out(r.rows[0])
  })

  /** Change the profile or the logo. Needs the settings right (the Owner by default). */
  app.put('/company', async req => {
    const p = me(req)
    requirePerm(p, 'settings', 'create')
    const b = CompanyIn.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const cur = await tx.query<Row>('SELECT * FROM company WHERE id=$1 FOR UPDATE', [p.companyId])
      const c = cur.rows[0]
      if (!c) throw notFound('Company')
      if (c.version !== b.version) throw conflict('Someone else changed the company profile. Reload and try again.')
      const n = (v: string) => v || null
      const r = await tx.query<Row>(`UPDATE company SET name=$2, legal_name=$3, trn=$4, address=$5, phone=$6, email=$7, logo_url=$8, version=version+1
        WHERE id=$1 RETURNING *`, [p.companyId, b.name, n(b.legalName), n(b.trn), n(b.address), n(b.phone), n(b.email), n(b.logoUrl)])
      const short = (x: Row) => ({ ...out(x), logoUrl: x.logo_url ? `${x.logo_url.length} characters` : '' })
      await audit(tx, p, 'update', 'company', p.companyId, short(c), short(r.rows[0]!), req.ip)
      return out(r.rows[0]!)
    })
  })

  /** Stock valuation: weighted average (default) or FIFO. Before any stock has moved it can change freely. After that,
   *  only from the start of a financial year (1 January) on which no stock has moved yet; movements dated before that
   *  are then closed, so costs already worked out never change. */
  app.put('/company/valuation', async req => {
    const p = me(req)
    requirePerm(p, 'settings', 'create')
    const b = z.object({ method: z.enum(['average', 'fifo']), from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const cur = (await tx.query<Row>('SELECT * FROM company WHERE id=$1 FOR UPDATE', [p.companyId])).rows[0]
      if (!cur) throw notFound('Company')
      if (cur.valuation === b.method) throw badRequest(`Stock is already valued by ${valuationName(b.method)}.`)
      const moved = (await tx.query<{ n: string; last: string | null }>(`SELECT count(*) AS n, to_char(max(move_date), 'YYYY-MM-DD') AS last FROM stock_move WHERE company_id=$1`, [p.companyId])).rows[0]!
      let from: string | null = null
      if (Number(moved.n) > 0) {
        if (!b.from) throw conflict(`Stock has already moved, so the method can only change from the start of a financial year. Choose 1 January of the year to change from.`)
        if (!b.from.endsWith('-01-01')) throw badRequest('The method can only change from the start of a financial year (1 January).')
        if (b.from > today()) throw badRequest('Choose the start of the current financial year or an earlier one, not a future date.')
        if (moved.last && moved.last >= b.from) throw conflict(`Stock has moved on or after ${b.from} (last on ${moved.last}), so the method cannot change from that date. Change it before the first movement of a new year.`)
        const prev = cur.valuation_from ? ymd(cur.valuation_from) : null
        if (prev && b.from <= prev) throw conflict(`The method last changed from ${prev}; choose a later year.`)
        from = b.from
      }
      if (b.method === 'fifo') {
        // what is in stock now becomes the first lot, at today's average
        await tx.query(`INSERT INTO cost_layer (company_id, sku, in_date, qty_in, qty_left, unit_cost, source)
                        SELECT company_id, sku, $2::date, qty, qty, avg_cost, 'Stock held when FIFO started' FROM item_cost WHERE company_id=$1 AND qty > 0`,
          [p.companyId, from ?? today()])
      } else {
        // the average carries on from what the open lots are worth (already kept as the average)
        await tx.query('UPDATE cost_layer SET qty_left = 0 WHERE company_id=$1 AND qty_left > 0', [p.companyId])
      }
      const r = await tx.query<Row>('UPDATE company SET valuation=$2, valuation_from=$3, version=version+1 WHERE id=$1 RETURNING *', [p.companyId, b.method, from])
      await audit(tx, p, 'update', 'company', p.companyId, { valuation: cur.valuation }, { valuation: b.method, from }, req.ip)
      return out(r.rows[0]!)
    })
  })

  /** The companies in this group (name and logo), for the company list. */
  app.get('/companies', async req => {
    const p = me(req)
    const token = req.cookies[SESSION_COOKIE]!
    const r = await withCompany(db, p.companyId, tx => tx.query<{ id: string; name: string; logo_url: string | null; active: boolean; created_at: Date }>(
      'SELECT * FROM company_group($1)', [sha256(token)]))
    return r.rows.map(x => ({ id: x.id, name: x.name, logoUrl: x.logo_url ?? '', active: x.active, createdAt: x.created_at, current: x.id === p.companyId }))
  })

  /** An Owner adds a sister company: its own books, numbering and users, with its own first Owner who signs in
   *  with their own email. Users of one company do not see the other's records. */
  app.post('/companies', async req => {
    const p = me(req)
    if (p.roleId !== 'owner') throw forbidden('Only an Owner can add a company.')
    const b = NewCompanyIn.parse(req.body)
    const problem = passwordProblem(b.owner.password)
    if (problem) throw badRequest(problem)
    const token = req.cookies[SESSION_COOKIE]!
    // a readable id from the name, made unique within the platform
    const base = slug(b.name)
    const taken = await withCompany(db, p.companyId, tx => tx.query<{ id: string }>('SELECT id FROM company_group($1)', [sha256(token)]))
    let id = base, i = 2
    const ids = new Set(taken.rows.map(r => r.id))
    while (ids.has(id)) id = `${base}-${i++}`
    const code = b.branch?.code.toUpperCase()
    const tryCreate = (cid: string) => createGroupCompany(db, sha256(token), {
      id: cid, name: b.name, trn: b.trn || undefined, owner: b.owner,
      branches: b.branch ? [{ code: code!, name: b.branch.name, city: b.branch.city, warehouses: [{ code: `${code}-MAIN`, name: `${b.branch.name} main store` }] }] : [],
    })
    let res
    try { res = await tryCreate(id) } catch (e) {
      const pg = e as { code?: string; constraint?: string }
      if (pg.code === '23505' && pg.constraint === 'app_user_email') throw conflict('That email already signs in to a company. Use another email for the new company\'s Owner.')
      if (pg.code !== '23505') throw e
      id = `${base}-${Date.now().toString(36)}` // the id is taken by a company outside this group
      res = await tryCreate(id)
    }
    await withCompany(db, p.companyId, tx => audit(tx, p, 'create', 'company', id, null, { name: b.name, owner: b.owner.email }, req.ip))
    return { id, groupId: res.groupId, ownerEmail: b.owner.email.toLowerCase() }
  })
}
