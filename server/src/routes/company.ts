import { NAME_PARTS, NAME_SEPS } from '../../../src/lib/fileName.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany, withTx } from '../db.js'
import { audit } from '../audit.js'
import { requirePerm, notFound, conflict, forbidden, badRequest } from '../access.js'
import { IS_STOCK_ACCOUNT } from '../itemLedgerKinds.js'
import { me } from '../app.js'
import { createGroupCompany } from '../company.js'
import { chosenPasswordProblem, sha256 } from '../password.js'
import { SESSION_COOKIE } from '../session.js'
import { today, valuationName } from '../stock.js'
import { D } from '../money.js'
import { branchOrders, noStockBranches } from '../process/engine.js'
import { currencyName } from '../fx.js'
import { creditRuleOf, publishSalesRules, readControls } from '../controls.js'
import { ensureListValue } from '../lists.js'
import { checkFields } from '../masterFields.js'
import { ContactQr, printTemplateRoutes } from './printtemplates.js'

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
  // printed documents (UAT 8 Dec); left out by an older screen, they are kept as they are
  printBank: text(1000).optional(), printNotes: text(2000).optional(), signatureUrl: logo.optional(), docFooter: text(300).optional(),
})
const NewCompanyIn = z.object({
  name: text(120).min(2), trn: text(20).default(''),
  // the currency its books are kept in; every amount and report is in it (AED when left out)
  baseCurrency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Choose the base currency.').default('AED'),
  // left out: the Owner adding it is its Owner too, and switches to it with the same sign-in
  owner: z.object({ name: text(120).min(1), email: z.string().trim().email().max(200), password: z.string().min(1).max(200) }).optional(),
  branch: z.object({ code: z.string().trim().min(1).max(10).regex(/^[A-Za-z0-9-]+$/), name: text(120).min(1), city: text(80).default('') }).optional(),
})
const slug = (s: string) => s.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/^(\d)/, 'c-$1').slice(0, 28) || 'company'

type Row = { id: string; name: string; legal_name: string | null; trn: string | null; address: string | null; phone: string | null; email: string | null; logo_url: string | null; print_bank?: string; print_notes?: string; signature_url?: string | null; doc_footer?: string; base_currency: string; country: string; group_id: string; version: number; valuation: 'average' | 'fifo'; valuation_from: Date | string | null; features?: unknown; item_pictures_in_reports?: boolean }
const out = (r: Row) => ({ id: r.id, name: r.name, legalName: r.legal_name ?? '', trn: r.trn ?? '', address: r.address ?? '', phone: r.phone ?? '', email: r.email ?? '',
  logoUrl: r.logo_url ?? '', baseCurrency: r.base_currency, country: r.country, groupId: r.group_id, version: r.version,
  valuation: r.valuation, valuationFrom: r.valuation_from ? ymd(r.valuation_from) : null, features: r.features ?? null,
  printBank: r.print_bank ?? '', printNotes: r.print_notes ?? '', signatureUrl: r.signature_url ?? '', docFooter: r.doc_footer ?? '',
  // BR-61: pictures in item lists and reports, switched by an administrator (off by default)
  itemPicturesInReports: !!r.item_pictures_in_reports })
const ymd = (v: Date | string) => (typeof v === 'string' ? v.slice(0, 10) : new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(v))

export async function companyRoutes(app: FastifyInstance) {
  const db = app.db

  /** The signed-in company's profile and letterhead. */
  app.get('/company', async req => {
    const p = me(req)
    const [r, docOrders, noStockAt, controls] = await withCompany(db, p.companyId, async tx => [await tx.query<Row & { posted: boolean }>(
      'SELECT c.*, EXISTS (SELECT 1 FROM journal j WHERE j.company_id=c.id) AS posted FROM company c WHERE c.id=$1', [p.companyId]), await branchOrders(tx, p.companyId), await noStockBranches(tx, p), await readControls(tx, p.companyId)] as const)
    if (!r.rows[0]) throw notFound('Company')
    // Workflow Studio 2A: only where a branch chose its own order of documents, so the screens offer the right first document
    return { ...out(r.rows[0]), baseCurrencyLocked: r.rows[0].posted, ...(docOrders ? { docOrders } : {}), controls,
      // client list 23 Dec (DN-04): the branches where this user may deliver goods the store does not hold
      ...(noStockAt ? { noStockAt } : {}) }
  })

  /** The base currency, chosen when the company was created. The Owner may still change it until the first posting;
   *  after that it is locked (the database refuses too), because every amount already booked is in it. */
  app.put('/company/base-currency', async req => {
    const p = me(req)
    requirePerm(p, 'settings', 'create')
    const b = z.object({ currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Choose the base currency.') }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const cur = (await tx.query<Row>('SELECT * FROM company WHERE id=$1 FOR UPDATE', [p.companyId])).rows[0]
      if (!cur) throw notFound('Company')
      if (cur.base_currency === b.currency) throw badRequest(`The books are already kept in ${b.currency}.`)
      if ((await tx.query('SELECT 1 FROM journal WHERE company_id=$1 LIMIT 1', [p.companyId])).rowCount)
        throw conflict(`The books are kept in ${cur.base_currency} and entries have already been posted, so the base currency is locked.`)
      await ensureListValue(tx, p.companyId, 'currency', b.currency, currencyName(b.currency))
      const r = await tx.query<Row>('UPDATE company SET base_currency=$2, version=version+1 WHERE id=$1 RETURNING *', [p.companyId, b.currency])
      // nothing is posted yet, so bank accounts and parties kept in the old base currency follow the new one
      await tx.query('UPDATE bank_account SET currency=$3, version=version+1 WHERE company_id=$1 AND currency=$2', [p.companyId, cur.base_currency, b.currency])
      await tx.query('UPDATE party SET currency=$3, version=version+1 WHERE company_id=$1 AND currency=$2', [p.companyId, cur.base_currency, b.currency])
      await tx.query('UPDATE party SET allowed_currencies=(SELECT array_agg(DISTINCT CASE WHEN x=$2 THEN $3 ELSE x END) FROM unnest(allowed_currencies) x) WHERE company_id=$1 AND $2 = ANY(allowed_currencies)', [p.companyId, cur.base_currency, b.currency])
      await audit(tx, p, 'update', 'company', p.companyId, { baseCurrency: cur.base_currency }, { baseCurrency: b.currency }, req.ip)
      return { ...out(r.rows[0]!), baseCurrencyLocked: false }
    })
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
      checkFields(b, out(c), { name: 'name', legalName: 'name', phone: 'phone', email: 'email', ...(c.country === 'AE' ? { trn: 'trn' as const } : {}) })
      const n = (v: string) => v || null
      const r = await tx.query<Row>(`UPDATE company SET name=$2, legal_name=$3, trn=$4, address=$5, phone=$6, email=$7, logo_url=$8, version=version+1
        WHERE id=$1 RETURNING *`, [p.companyId, b.name, n(b.legalName), n(b.trn), n(b.address), n(b.phone), n(b.email), n(b.logoUrl)])
      if (b.printBank !== undefined || b.printNotes !== undefined || b.signatureUrl !== undefined || b.docFooter !== undefined)
        r.rows[0] = (await tx.query<Row>(`UPDATE company SET print_bank=COALESCE($2, print_bank), print_notes=COALESCE($3, print_notes),
          signature_url=CASE WHEN $4::text IS NULL THEN signature_url ELSE NULLIF($4, '') END, doc_footer=COALESCE($5, doc_footer) WHERE id=$1 RETURNING *`,
          [p.companyId, b.printBank ?? null, b.printNotes ?? null, b.signatureUrl ?? null, b.docFooter ?? null])).rows[0]!
      const short = (x: Row) => ({ ...out(x), logoUrl: x.logo_url ? `${x.logo_url.length} characters` : '', signatureUrl: x.signature_url ? `${x.signature_url.length} characters` : '' })
      await audit(tx, p, 'update', 'company', p.companyId, short(c), short(r.rows[0]!), req.ip)
      return out(r.rows[0]!)
    })
  })

  /** Industry and features: which industries the company works in, the screens and modules switched off, and the edition. Owner (settings) only. */
  app.put('/company/features', async req => {
    const p = me(req)
    requirePerm(p, 'settings', 'create')
    const key = z.string().regex(/^[a-z-]+(:[a-z0-9-]+)?$/).max(60)
    const b = z.object({
      industries: z.array(z.enum(['trading', 'retail', 'services', 'manufacturing', 'contracting'])).min(1, 'Tick at least one industry.').max(5),
      hiddenPages: z.array(key).max(400).default([]), hiddenModules: z.array(key).max(40).default([]),
      edition: z.enum(['starter', 'business', 'enterprise']).default('business'),
    }).parse(req.body)
    const f = { industries: [...new Set(b.industries)], hiddenPages: [...new Set(b.hiddenPages)], hiddenModules: [...new Set(b.hiddenModules)], edition: b.edition }
    return withCompany(db, p.companyId, async tx => {
      const cur = (await tx.query<Row>('SELECT features FROM company WHERE id=$1 FOR UPDATE', [p.companyId])).rows[0]
      if (!cur) throw notFound('Company')
      // merged, so the theme kept in the same place stays as it is
      await tx.query(`UPDATE company SET features=COALESCE(features, '{}'::jsonb) || $2::jsonb WHERE id=$1`, [p.companyId, JSON.stringify(f)])
      await audit(tx, p, 'update', 'company_features', p.companyId, cur.features ?? null, f, req.ip)
      return f
    })
  })

  /** 20 Dec: BRD BR-07 as a company switch. pickOnly true: documents only pick customers and suppliers (made in Masters);
   *  false: documents offer "+ New customer" and "+ New supplier" to roles that may create them. Kept with the features. */
  app.put('/company/party-new', async req => {
    const p = me(req)
    requirePerm(p, 'settings', 'create')
    const b = z.object({ pickOnly: z.boolean() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const cur = (await tx.query<Row>('SELECT features FROM company WHERE id=$1 FOR UPDATE', [p.companyId])).rows[0]
      if (!cur) throw notFound('Company')
      const was = !!(cur.features as { partyPickOnly?: boolean } | null)?.partyPickOnly
      await tx.query(`UPDATE company SET features=COALESCE(features, '{}'::jsonb) || $2::jsonb WHERE id=$1`, [p.companyId, JSON.stringify({ partyPickOnly: b.pickOnly })])
      await audit(tx, p, 'update', 'company_party_new', p.companyId, { partyPickOnly: was }, { partyPickOnly: b.pickOnly }, req.ip)
      return { partyPickOnly: b.pickOnly }
    })
  })

  /** 26 Dec (UAT: "not connected to the server yet"): Sales & Stock Controls. What is left out stays as it is. */
  app.put('/company/controls', async req => {
    const p = me(req)
    requirePerm(p, 'settings', 'create')
    const parsed = z.object({
      bottomPrice: z.enum(['block', 'warn', 'off']), creditDays: z.enum(['hold', 'block', 'warn', 'off']),
      graceDays: z.number('Enter the grace days as a number.').int('Enter the grace days as a whole number.').min(0, 'Grace days must be zero or more.').max(120, 'Grace days can be 120 at most.'),
      maxLineDiscount: z.number('Enter the discount as a number.').min(0, 'The highest line discount must be between 0 and 100%.').max(100, 'The highest line discount must be between 0 and 100%.'),
      customerRisk: z.enum(['off', 'warn', 'block']), creditLimit: z.enum(['hold', 'block', 'warn', 'off']), negativeStock: z.enum(['block', 'allow']),
    }).partial().strict().safeParse(req.body)
    if (!parsed.success) throw badRequest(parsed.error.issues[0]?.message ?? 'Check the control.')
    const { customerRisk, creditLimit, negativeStock, ...own } = parsed.data
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT 1 FROM company WHERE id=$1 FOR UPDATE', [p.companyId])
      const was = await readControls(tx, p.companyId)
      if (Object.keys(own).length) await tx.query(`UPDATE company SET features=COALESCE(features, '{}'::jsonb) || jsonb_build_object('controls', COALESCE(features->'controls', '{}'::jsonb) || $2::jsonb) WHERE id=$1`, [p.companyId, JSON.stringify(own)])
      if (customerRisk) await tx.query('UPDATE company SET customer_risk_policy=$2 WHERE id=$1', [p.companyId, customerRisk])
      const rules = { ...(creditLimit && creditLimit !== was.creditLimit ? { creditLimit: creditRuleOf(creditLimit) } : {}), ...(negativeStock && negativeStock !== was.negativeStock ? { deliverNoStock: negativeStock === 'allow' } : {}) }
      if (Object.keys(rules).length) await publishSalesRules(tx, p, rules, req.ip)
      const now = await readControls(tx, p.companyId)
      const changed = (c: typeof was) => Object.fromEntries(Object.keys(parsed.data).map(k => [k, c[k as keyof typeof c]]))
      await audit(tx, p, 'update', 'company_controls', p.companyId, changed(was), changed(now), req.ip)
      return now
    })
  })

  /** Theme and brand colour for the whole company (UAT 14 Dec: picking one said "not connected to the server yet").
   *  Kept with the features, so it reaches every user of the company. Settings right (the Owner by default). */
  app.put('/company/theme', async req => {
    const p = me(req)
    requirePerm(p, 'settings', 'create')
    const parsed = z.object({
      theme: z.string().trim().regex(/^[a-z-]{2,30}$/, 'Choose a theme.'),
      brandColor: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, 'The brand colour must be a hex code such as #0f766e.').optional(),
    }).refine(x => x.theme !== 'custom' || !!x.brandColor, { message: 'Type a brand colour such as #0f766e.', path: ['brandColor'] }).safeParse(req.body)
    // the plain reason, so the person sees what to correct
    if (!parsed.success) throw badRequest(parsed.error.issues[0]?.message ?? 'Choose a theme.')
    const b = parsed.data
    const t = { theme: b.theme, ...(b.theme === 'custom' ? { brandColor: b.brandColor!.toLowerCase() } : {}) }
    return withCompany(db, p.companyId, async tx => {
      const cur = (await tx.query<Row>('SELECT features FROM company WHERE id=$1 FOR UPDATE', [p.companyId])).rows[0]
      if (!cur) throw notFound('Company')
      const was = (cur.features ?? {}) as { theme?: string; brandColor?: string }
      await tx.query(`UPDATE company SET features=COALESCE(features, '{}'::jsonb) || $2::jsonb WHERE id=$1`, [p.companyId, JSON.stringify(t)])
      await audit(tx, p, 'update', 'company_theme', p.companyId, { theme: was.theme ?? null, brandColor: was.brandColor ?? null }, t, req.ip)
      return t
    })
  })

  /** 2 Jan: what a saved, printed or sent document's file is called: the parts, their order and what stands between them. */
  app.put('/company/file-naming', async req => {
    const p = me(req)
    requirePerm(p, 'settings', 'create')
    const parsed = z.object({ parts: z.array(z.enum(NAME_PARTS)).min(1).max(NAME_PARTS.length), sep: z.enum(NAME_SEPS) }).strict()
      .refine(n => new Set(n.parts).size === n.parts.length, 'Each part can be in the name once.')
      .refine(n => n.parts.includes('no'), 'The document number must stay in the name, so two files never have the same one.').safeParse(req.body)
    if (!parsed.success) throw badRequest(parsed.error.issues.find(i => i.code === 'custom')?.message ?? 'Choose the parts of the file name.')
    return withCompany(db, p.companyId, async tx => {
      const cur = (await tx.query<Row>('SELECT features FROM company WHERE id=$1 FOR UPDATE', [p.companyId])).rows[0]
      if (!cur) throw notFound('Company')
      await tx.query(`UPDATE company SET features=COALESCE(features, '{}'::jsonb) || $2::jsonb WHERE id=$1`, [p.companyId, JSON.stringify({ fileNaming: parsed.data })])
      await audit(tx, p, 'update', 'company_file_naming', p.companyId, (cur.features as { fileNaming?: unknown } | null)?.fileNaming ?? null, parsed.data, req.ip)
      return { fileNaming: parsed.data }
    })
  })

  /** 25 Dec: how customer documents and statements look (layout, colour, columns, sections, closing message, ageing
   *  periods), chosen on the document itself and used by everyone. Kept with the features. */
  app.put('/company/paper', async req => {
    const p = me(req)
    requirePerm(p, 'settings', 'create')
    const key = z.string().regex(/^[a-z-]{1,30}(:[a-z]{1,20})?$/), Spot = z.enum(['top', 'side', 'left', 'center', 'right', 'off'])
    const parsed = z.object({
      look: z.enum(['cards', 'band', 'letterhead', 'plain']),
      accent: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, 'The colour must be a hex code such as #0f5c63.'),
      arabic: z.boolean(), hide: z.array(key).max(20), hideCols: z.array(key).max(200), message: text(1000),
      /** 31 Dec: the document types that print the items' pictures; left out, the standard (quotations and sales orders) */
      pictures: z.array(z.string().regex(/^[a-z-]{2,30}$/)).max(60).optional(),
      ageing: z.array(z.number().int().min(1).max(3650)).min(1, 'Enter at least one ageing period.').max(10, 'Enter at most ten ageing periods.')
        .refine(a => a.every((n, i) => !i || n > a[i - 1]!), 'Each ageing period must end later than the one before it.'),
      /** 2 Jan: where the company's address, phone, email and QR code stand on its documents; left out, under the company name and no code */
      contact: z.object({ address: Spot, phone: Spot, email: Spot, qr: Spot, code: ContactQr }).strict().optional(),
    }).strict().safeParse(req.body)
    if (!parsed.success) throw badRequest(parsed.error.issues[0]?.message ?? 'Check the document design.')
    const paper = { ...parsed.data, accent: parsed.data.accent.toLowerCase(), hide: [...new Set(parsed.data.hide)], hideCols: [...new Set(parsed.data.hideCols)], ...(parsed.data.pictures ? { pictures: [...new Set(parsed.data.pictures)] } : {}) }
    return withCompany(db, p.companyId, async tx => {
      const cur = (await tx.query<Row>('SELECT features FROM company WHERE id=$1 FOR UPDATE', [p.companyId])).rows[0]
      if (!cur) throw notFound('Company')
      await tx.query(`UPDATE company SET features=COALESCE(features, '{}'::jsonb) || $2::jsonb WHERE id=$1`, [p.companyId, JSON.stringify({ paper })])
      await audit(tx, p, 'update', 'company_paper', p.companyId, (cur.features as { paper?: unknown } | null)?.paper ?? null, paper, req.ip)
      return { paper }
    })
  })

  await printTemplateRoutes(app)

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

  /**
   * The group at a glance: for each company of the group this person may open with finance rights, what
   * customers owe and what is owed to suppliers (open invoices and bills, opening ones included), and cash
   * and bank, stock and this month's income and profit from the company's own ledger; and the group total. Inter-company balances are not netted off yet.
   */
  app.get('/group/summary', async req => {
    const p = me(req)
    const q = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).optional() }).parse(req.query)
    const month = q.month ?? today().slice(0, 7)
    const cos = (await withTx(db, tx => tx.query<{ company_id: string; name: string; logo_url: string | null; role_name: string; perms: Record<string, string[]>; current: boolean }>(
      'SELECT company_id, name, logo_url, role_name, perms, current FROM auth_companies($1)', [sha256(req.cookies[SESSION_COOKIE] ?? '')]))).rows
    const mine = cos.filter(c => c.perms?.finance?.includes('view'))
    if (!mine.some(c => c.current)) requirePerm(p, 'finance', 'view')
    const rows: ({ id: string; name: string; logoUrl: string; role: string; current: boolean } & Record<'receivable' | 'payable' | 'cash' | 'stock' | 'monthIncome' | 'monthProfit', string>)[] = []
    for (const c of mine) {
      const r = (await withCompany(db, c.company_id, tx => tx.query<Record<string, string>>(
        `SELECT
           (SELECT COALESCE(sum(v.total - v.paid - v.credited), 0) FROM sales_invoice v WHERE v.company_id=$1) AS receivable,
           (SELECT COALESCE(sum(b.total - b.paid), 0) FROM purchase_bill b WHERE b.company_id=$1) AS payable,
           COALESCE(sum(l.debit - l.credit) FILTER (WHERE a.bank), 0) AS cash,
           COALESCE(sum(l.debit - l.credit) FILTER (WHERE ${IS_STOCK_ACCOUNT}), 0) AS stock,
           COALESCE(sum(l.credit - l.debit) FILTER (WHERE a.type = 'Income' AND to_char(j.journal_date, 'YYYY-MM') = $2), 0) AS "monthIncome",
           COALESCE(sum(l.debit - l.credit) FILTER (WHERE a.type = 'Expense' AND to_char(j.journal_date, 'YYYY-MM') = $2), 0) AS "monthExpense"
         FROM journal_line l JOIN journal j ON j.company_id=l.company_id AND j.id=l.journal_id
         JOIN account a ON a.company_id=l.company_id AND a.code=l.account
         WHERE l.company_id=$1`, [c.company_id, month]))).rows[0]!
      rows.push({ id: c.company_id, name: c.name, logoUrl: c.logo_url ?? '', role: c.role_name, current: c.current,
        receivable: D(r.receivable!).toFixed(2), payable: D(r.payable!).toFixed(2), cash: D(r.cash!).toFixed(2), stock: D(r.stock!).toFixed(2),
        monthIncome: D(r.monthIncome!).toFixed(2), monthProfit: D(r.monthIncome!).minus(r.monthExpense!).toFixed(2) })
    }
    const keys = ['receivable', 'payable', 'cash', 'stock', 'monthIncome', 'monthProfit'] as const
    const total = Object.fromEntries(keys.map(k => [k, rows.reduce((t, x) => t.plus(x[k]), D(0)).toFixed(2)]))
    return { month, companies: rows, total, hidden: cos.length - mine.length }
  })

  /** An Owner adds a sister company: its own books, numbering and users, with its own first Owner who signs in
   *  with their own email. Users of one company do not see the other's records. */
  app.post('/companies', async req => {
    const p = me(req)
    if (p.roleId !== 'owner') throw forbidden('Only an Owner can add a company.')
    const b = NewCompanyIn.parse(req.body)
    checkFields(b, null, { name: 'name', ...(b.baseCurrency === 'AED' ? { trn: 'trn' as const } : {}) })
    if (b.owner) checkFields(b.owner, null, { name: 'person', email: 'email' })
    if (b.branch) checkFields(b.branch, null, { name: 'name' })
    // without an Owner (or naming themself) the Owner adding it owns it too, with the same sign-in;
    // someone who already signs in to a company of the group keeps their one password
    const self = !b.owner || b.owner.email.toLowerCase() === p.email.toLowerCase()
    const hashOf = async (email: string) => (await withCompany(db, p.companyId, tx => tx.query<{ password_hash: string }>(
      `SELECT password_hash FROM app_user WHERE company_id=$1 AND lower(email)=lower($2)
       UNION ALL SELECT password_hash FROM group_user_hash($3,$2) LIMIT 1`, [p.companyId, email, sha256(req.cookies[SESSION_COOKIE]!)]))).rows[0]?.password_hash
    const known = self ? await hashOf(p.email) : await hashOf(b.owner!.email)
    if (!known) { const problem = chosenPasswordProblem(b.owner!.password, [b.name, b.owner!.name, b.owner!.email]); if (problem) throw badRequest(problem) }
    const owner = self ? { name: p.name, email: p.email, password: '', passwordHash: known } : { ...b.owner!, ...(known ? { passwordHash: known } : {}) }
    const token = req.cookies[SESSION_COOKIE]!
    // a readable id from the name, made unique within the platform
    const base = slug(b.name)
    const taken = await withCompany(db, p.companyId, tx => tx.query<{ id: string }>('SELECT id FROM company_group($1)', [sha256(token)]))
    let id = base, i = 2
    const ids = new Set(taken.rows.map(r => r.id))
    while (ids.has(id)) id = `${base}-${i++}`
    const code = b.branch?.code.toUpperCase()
    const tryCreate = (cid: string) => createGroupCompany(db, sha256(token), {
      id: cid, name: b.name, trn: b.trn || undefined, owner, baseCurrency: b.baseCurrency,
      branches: b.branch ? [{ code: code!, name: b.branch.name, city: b.branch.city, warehouses: [{ code: `${code}-MAIN`, name: `${b.branch.name} main store` }] }] : [],
    })
    let res
    try { res = await tryCreate(id) } catch (e) {
      const pg = e as { code?: string; constraint?: string }
      if (pg.code === '23505' && pg.constraint === 'app_user_email') throw badRequest('That email cannot be used here. Use another email for the new company\'s Owner.') // no hint that it is used elsewhere (C11)
      if (pg.code !== '23505') throw e
      id = `${base}-${Date.now().toString(36)}` // the id is taken by a company outside this group
      res = await tryCreate(id)
    }
    await withCompany(db, p.companyId, tx => audit(tx, p, 'create', 'company', id, null, { name: b.name, owner: owner.email, baseCurrency: b.baseCurrency }, req.ip))
    return { id, groupId: res.groupId, ownerEmail: owner.email.toLowerCase(), sameSignIn: !b.owner, baseCurrency: b.baseCurrency }
  })
}
