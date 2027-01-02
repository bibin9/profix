import { registerBodyLimits } from './bodyLimits.js'
import { randomUUID } from 'node:crypto'
import { constants as zlibConstants } from 'node:zlib'
import path from 'node:path'
import { readFile, stat } from 'node:fs/promises'
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify'
import cookie from '@fastify/cookie'
import compress from '@fastify/compress'
import { ZodError } from 'zod'
import type { Db } from './db.js'
import { HttpError, requireScreenForPath, type Principal } from './access.js'
import { loadPrincipal, SESSION_COOKIE } from './session.js'
import { takeRequest, endRequest } from './throttle.js'
import { authRoutes } from './routes/auth.js'
import { userSettingRoutes } from './routes/usersettings.js'
import { customReportRoutes } from './routes/customreports.js'
import { orgRoutes } from './routes/org.js'
import { userRoutes } from './routes/users.js'
import { auditRoutes } from './routes/audit.js'
import { historyRoutes } from './routes/history.js'
import { masterRoutes } from './routes/masters.js'
import { inventoryRoutes } from './routes/inventory.js'
import { pickingRoutes } from './routes/picking.js'
import { backOrderRoutes } from './routes/backorders.js'
import { stockStatusRoutes } from './routes/stockstatus.js'
import { qualityRoutes } from './routes/quality.js'
import { manufacturingRoutes } from './routes/manufacturing.js'
import { rosterRoutes } from './routes/roster.js'
import { customFieldRoutes } from './routes/customfields.js'
import { closingRoutes } from './routes/closing.js'
import { procurementRoutes } from './routes/procurement.js'
import { variantRoutes } from './routes/variants.js'
import { catalogueRoutes } from './routes/catalogue.js'
import { itemSearchRoutes } from './routes/itemsearch.js'
import { priceHistoryRoutes } from './routes/pricehistory.js'
import { itemInsightRoutes } from './routes/iteminsight.js'
import { itemBatchRoutes } from './routes/itembatches.js'
import { commissionRoutes } from './routes/commissions.js'
import { commissionManagementRoutes } from './routes/commissionManagement.js'
import { packageRoutes } from './routes/packages.js'
import { deliveryNoteRoutes } from './routes/deliveryNotes.js'
import { hrRoutes } from './routes/hr.js'
import { purchaseRoutes } from './routes/purchase.js'
import { salesRoutes } from './routes/sales.js'
import { listRoutes } from './routes/lists.js'
import { landedChargeRoutes } from './routes/landedcharges.js'
import { customerPriceRoutes } from './routes/customerprices.js'
import { customerGroupRoutes } from './routes/customergroups.js'
import { chainDeleteRoutes } from './routes/chaindelete.js'
import { postingDraftRoutes } from './routes/postingDrafts.js'
import { bankRoutes } from './routes/banks.js'
import { coaRoutes } from './routes/coa.js'
import { importRoutes } from './routes/imports.js'
import { tallyLinkRoutes } from './routes/tallyLink.js'
import { insightRoutes } from './routes/insights.js'
import { freezeRoutes } from './routes/freeze.js'
import { attachmentRoutes } from './routes/attachments.js'
import { docNoteRoutes } from './routes/docnotes.js'
import { pictureRoutes } from './routes/pictures.js'
import { reportDataRoutes } from './routes/reportData.js'
import { searchRoutes } from './routes/search.js'
import { salesmenRoutes } from './routes/salesmen.js'
import { salesGoalRoutes } from './routes/salesgoals.js'
import { fxRoutes } from './routes/fx.js'
import { mcRoutes } from './routes/mc.js'
import { crmRoutes } from './routes/crm.js'
import { contraRoutes } from './routes/contra.js'
import { intercoRoutes } from './routes/interco.js'
import { settleRoutes } from './routes/settle.js'
import { returnRoutes } from './routes/returns.js'
import { advanceRoutes } from './routes/advances.js'
import { relatedRoutes } from './routes/related.js'
import { recurringRoutes } from './routes/recurring.js'
import { amortizationRoutes } from './routes/amortization.js'
import { openingRoutes } from './routes/opening.js'
import { assetRoutes } from './routes/assets.js'
import { portalRoutes } from './routes/portal.js'
import { appraisalRoutes } from './routes/appraisals.js'
import { projectRoutes } from './routes/projects.js'
import { departmentRoutes } from './routes/departments.js'
import { budgetRoutes } from './routes/budgets.js'
import { paperRoutes } from './routes/paper.js'
import { ctaxRoutes } from './routes/ctax.js'
import { serviceRoutes } from './routes/service.js'
import { hrTimeRoutes } from './routes/hrtime.js'
import { eInvoiceRoutes } from './routes/einvoice.js'
import { eInvSendRoutes } from './routes/einvSend.js'
import { eInvReceiveRoutes } from './routes/einvReceive.js'
import { claimRoutes } from './routes/claims.js'
import { recruitmentRoutes } from './routes/recruitment.js'
import { estimateRoutes } from './routes/estimates.js'
import { campaignRoutes } from './routes/campaigns.js'
import { messageRoutes } from './routes/messages.js'
import { ticketRoutes } from './routes/tickets.js'
import { suggestionRoutes } from './routes/suggestions.js'
import { crmPlusRoutes } from './routes/crmplus.js'
import { leadToolRoutes } from './routes/leadtools.js'
import { crmSetupRoutes } from './routes/crmsetup.js'
import { customerMergeRoutes } from './routes/customermerge.js'
import { homeRoutes } from './routes/home.js'
import { homeFigureRoutes } from './routes/homeFigures.js'
import { bankFeedRoutes } from './routes/bankfeed.js'
import { reportRoutes } from './routes/reports.js'
import { companyRoutes } from './routes/company.js'
import { pricingRoutes } from './routes/pricing.js'
import { bankingRoutes } from './routes/banking.js'
import { factoryResetRoutes } from './routes/factoryreset.js'
import { backupRoutes } from './routes/backups.js'
import { maintenance, MAINTENANCE_MESSAGE } from './maintenance.js'
import { recordRoutes } from './routes/records.js'
import { processRoutes } from './routes/process.js'
import { registerSaveOnce } from './once.js'
import { KEEP_HEADER, reading, TABLES_HEADER, tablesRead, type Reading } from './changes.js'
import { bookRoutes } from './routes/books.js'
import { procReportRoutes } from './routes/procreports.js'
import { cashVatRoutes } from './routes/cashVat.js'
import { registerRoutes } from './routes/registers.js'
import { catReportRoutes } from './routes/catreports.js'
import { lineCostRoutes } from './routes/linecost.js'
import { assistRoutes } from './routes/assist.js'
import { readBillRoutes } from './routes/readbill.js'
import { mailRoutes } from './routes/mail.js'
import { docWhatsAppRoutes } from './routes/docwhatsapp.js'

declare module 'fastify' {
  interface FastifyRequest { principal: Principal | null }
  interface FastifyInstance { db: Db }
}

/** The signed-in user, or a 401. */
export function me(req: FastifyRequest): Principal {
  if (!req.principal) throw new HttpError(401, 'Please sign in.', 'unauthenticated')
  return req.principal
}

export async function buildApp(db: Db, opts: { logger?: boolean; webDir?: string } = {}): Promise<FastifyInstance> {
  // every request carries an id (the caller's x-request-id, else a new one), returned in x-request-id and written to the log,
  // so a slow or failed call seen in a browser or a load test can be found in the server log (security and load review L01)
  const app = Fastify({ logger: opts.logger ?? false, trustProxy: true, bodyLimit: 2 * 1024 * 1024, requestIdHeader: 'x-request-id',
    genReqId: () => randomUUID() })
  app.decorate('db', db)
  await app.register(cookie)
  // gzip or brotli for the screens and every JSON answer over 1 KB: the books load as a few large lists, which shrink
  // by 85-90%, so a slow or distant connection gets them several times faster (UAT "Loading your books…")
  await app.register(compress, { global: true, threshold: 1024, encodings: ['br', 'gzip'], brotliOptions: { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 } } })
  app.decorateRequest('principal', null)

  // a system backup is being restored: nothing is read or written until it is done (health keeps answering, so the host does not restart the server)
  app.addHook('onRequest', async req => {
    if (maintenance.on && req.url.startsWith('/api/') && req.url !== '/api/health') throw new HttpError(503, MAINTENANCE_MESSAGE, 'restoring')
  })

  // The caller's address (security review A4, A14, G1). A client can write any X-Forwarded-For, so it is never believed
  // as sent: behind Railway's edge, X-Real-IP is overwritten with the connecting address and is the one source used;
  // elsewhere the socket address is. The audit trail and the throttles below read req.ip, which follows this header.
  const behindRailway = !!(process.env.RAILWAY_ENVIRONMENT_NAME || process.env.RAILWAY_ENVIRONMENT || process.env.TRUST_X_REAL_IP === '1')
  app.addHook('onRequest', async (req, reply) => {
    const real = req.headers['x-real-ip']
    if (behindRailway && typeof real === 'string' && real) req.headers['x-forwarded-for'] = real.trim()
    else delete req.headers['x-forwarded-for']
    delete req.headers['x-real-ip']
    // a request budget per session, or per address without one; signing in has its own throttle
    if (req.url.startsWith('/api/') && req.url !== '/api/health' && !req.url.startsWith('/api/auth/login')) {
      const token = req.cookies[SESSION_COOKIE]
      const key = token ? `s:${token}` : `ip:${req.ip}`
      if (!takeRequest(key)) {
        reply.header('retry-after', '2')
        throw new HttpError(429, 'Too many requests at once. Wait a moment and try again.', 'rate_limited')
      }
      budgetKeys.set(req, key)
    }
  })
  const budgetKeys = new WeakMap<FastifyRequest, string>()
  const release = (req: FastifyRequest) => { const k = budgetKeys.get(req); if (k) { budgetKeys.delete(req); endRequest(k) } }
  app.addHook('onResponse', async req => release(req))
  app.addHook('onRequestAbort', async req => release(req))

  // A change sent from another site is refused (security review F2), beside the SameSite=Lax cookie: a browser names the
  // page that sent it in Origin, and in Sec-Fetch-Site. Requests with neither (scripts, curl) carry no cookie of a victim.
  // A dev screen on localhost may call an API on another localhost port; ALLOWED_ORIGINS adds other origins when needed.
  const extraOrigins = new Set((process.env.ALLOWED_ORIGINS ?? '').split(',').map(o => o.trim().toLowerCase()).filter(Boolean))
  // the service's own public address on Railway, in case its edge ever forwards another Host
  if (process.env.RAILWAY_PUBLIC_DOMAIN) extraOrigins.add(`https://${process.env.RAILWAY_PUBLIC_DOMAIN.toLowerCase()}`)
  const loopback = (h: string) => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(h)
  app.addHook('onRequest', async req => {
    if (!req.url.startsWith('/api/') || req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return
    const origin = req.headers.origin
    const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '').split(',')[0]!.trim().toLowerCase()
    let ok = true
    if (typeof origin === 'string') {
      let from = ''
      try { from = origin === 'null' ? '' : new URL(origin).host.toLowerCase() } catch { from = '' }
      ok = !!from && (from === host || (loopback(from) && loopback(host)) || extraOrigins.has(origin.toLowerCase()))
    } else if (req.headers['sec-fetch-site'] === 'cross-site') ok = false
    if (!ok) throw new HttpError(403, 'This request came from another site and was refused.', 'cross_site')
  })

  app.addHook('onRequest', async req => {
    const token = req.cookies[SESSION_COOKIE]
    req.principal = token ? await loadPrincipal(db, token) : null
    // a starting password must be changed before the session can do anything else (security review A5)
    if (req.principal?.mustChange && req.url.startsWith('/api/') && !MUST_CHANGE_OK.has(req.url.split('?')[0]!))
      throw new HttpError(403, 'Change your starting password before you go on.', 'must_change_password')
    // screen-level access (16 Dec): a role limited to some screens is refused the documents of every other screen
    if (req.principal && req.url.startsWith('/api/')) requireScreenForPath(req.principal, req.method, req.url)
  })

  // a request that only reads: it takes a reader's place in the database (saves keep theirs), and for a list the screens may
  // keep, the tables it was made from go back with it (changes.ts)
  const readings = new WeakMap<FastifyRequest, Reading>()
  app.addHook('onRequest', (req, _reply, done) => {
    if (req.method !== 'GET' || !req.url.startsWith('/api/') || req.url === '/api/health') return done()
    const r: Reading = { tables: new Set(), sql: new Set(), places: 0, keep: req.headers[KEEP_HEADER] === '1' }
    readings.set(req, r)
    reading.run(r, done)
  })
  app.addHook('onSend', async (req, reply) => {
    const r = readings.get(req)
    if (!r?.keep || reply.statusCode !== 200) return
    const tables = await tablesRead(db, r)
    if (tables) reply.header(TABLES_HEADER, tables.join(','))
  })

  // security headers on every response (security review S01, S03): HTTPS only once on HTTPS, no framing by other sites,
  // a referrer policy and no camera, microphone or location; the content policy is enforced (security review F4)
  app.addHook('onSend', async (req, reply) => {
    reply.header('x-request-id', req.id)
    if (req.protocol === 'https') reply.header('strict-transport-security', 'max-age=31536000')
    reply.header('x-frame-options', 'SAMEORIGIN')
    reply.header('referrer-policy', 'strict-origin-when-cross-origin')
    reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=()')
    // a route with its own stricter policy (attachments served sandboxed) keeps it
    if (!reply.hasHeader('content-security-policy')) reply.header('content-security-policy', CSP)
    // API answers hold business data: never sniffed as another type, never kept by a browser or proxy cache (F5, F6)
    if (req.url.startsWith('/api/')) {
      reply.header('x-content-type-options', 'nosniff')
      if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store')
    }
    // the time the server spent, shown per request in the browser's Network tab (Timing), to tell a slow server from a slow network
    reply.header('server-timing', `app;dur=${reply.elapsedTime.toFixed(1)}`)
  })
  // a slow answer is logged with its id, route and time, at warn level so it stands out (L01)
  app.addHook('onResponse', async (req, reply) => {
    const ms = reply.elapsedTime
    if (ms > 1500) req.log.warn({ reqId: req.id, method: req.method, route: req.routeOptions.url, status: reply.statusCode, ms: Math.round(ms) }, 'slow request')
  })

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.code, message: err.message })
    if (err instanceof ZodError) return reply.status(400).send({ error: 'bad_request', message: 'Some fields are missing or invalid.', issues: err.issues })
    const pgCode = (err as { code?: string }).code
    // books closed (migration 038): the database refuses anything dated in a closed period, with a message for the user
    if (pgCode === 'PX001') return reply.status(409).send({ error: 'conflict', message: (err as Error).message })
    if (pgCode === '23505') return reply.status(409).send({ error: 'conflict', message: 'A record with this code already exists.' })
    if (pgCode === '23514') return reply.status(400).send({ error: 'bad_request', message: 'A value is outside what is allowed.' })
    // an impossible date such as 2026-02-31 in a filter or a form (security retest G2)
    if (pgCode === '22008' || pgCode === '22007') return reply.status(400).send({ error: 'bad_request', message: 'A date is not a real calendar date. Use YYYY-MM-DD.' })
    if (pgCode === '23503') return reply.status(400).send({ error: 'bad_request', message: 'A linked record does not exist.' })
    app.log.error(err)
    const status = (err as { statusCode?: number }).statusCode
    if (status && status < 500) return reply.status(status).send({ error: 'bad_request', message: err instanceof Error ? err.message : 'Bad request' })
    return reply.status(500).send({ error: 'server_error', message: 'Something went wrong. It has been logged.' })
  })

  // absurd quantities, money figures and dates are refused on every save, whatever the screen (round 16)
  registerBodyLimits(app)
  // a save sent twice is posted once (financial review 9 Dec)
  registerSaveOnce(app, db)

  app.get('/api/health', async () => {
    await db.query('SELECT 1')
    // the deployed build, so a tester can see that the latest push is live
    return { ok: true, version: (process.env.RAILWAY_GIT_COMMIT_SHA ?? process.env.GIT_SHA ?? '').slice(0, 7) || undefined }
  })
  await app.register(authRoutes, { prefix: '/api/auth' })
  await app.register(orgRoutes, { prefix: '/api' })
  await app.register(userRoutes, { prefix: '/api' })
  await app.register(userSettingRoutes, { prefix: '/api' })
  await app.register(customReportRoutes, { prefix: '/api' })
  await app.register(auditRoutes, { prefix: '/api' })
  await app.register(historyRoutes, { prefix: '/api' })
  await app.register(masterRoutes, { prefix: '/api' })
  await app.register(inventoryRoutes, { prefix: '/api' })
  await app.register(pickingRoutes, { prefix: '/api' })
  await app.register(backOrderRoutes, { prefix: '/api' })
  await app.register(stockStatusRoutes, { prefix: '/api' })
  await app.register(qualityRoutes, { prefix: '/api' })
  await app.register(manufacturingRoutes, { prefix: '/api' })
  await app.register(rosterRoutes, { prefix: '/api' })
  await app.register(customFieldRoutes, { prefix: '/api' })
  await app.register(closingRoutes, { prefix: '/api' })
  await app.register(procurementRoutes, { prefix: '/api' })
  await app.register(variantRoutes, { prefix: '/api' })
  await app.register(catalogueRoutes, { prefix: '/api' })
  await app.register(itemSearchRoutes, { prefix: '/api' })
  await app.register(priceHistoryRoutes, { prefix: '/api' })
  await app.register(itemInsightRoutes, { prefix: '/api' })
  await app.register(itemBatchRoutes, { prefix: '/api' })
  await app.register(lineCostRoutes, { prefix: '/api' })
  await app.register(commissionRoutes, { prefix: '/api' })
  await app.register(commissionManagementRoutes, { prefix: '/api' })
  await app.register(packageRoutes, { prefix: '/api' })
  await app.register(deliveryNoteRoutes, { prefix: '/api' })
  await app.register(hrRoutes, { prefix: '/api' })
  await app.register(purchaseRoutes, { prefix: '/api' })
  await app.register(salesRoutes, { prefix: '/api' })
  await app.register(bookRoutes, { prefix: '/api' })
  await app.register(listRoutes, { prefix: '/api' })
  await app.register(landedChargeRoutes, { prefix: '/api' })
  await app.register(customerPriceRoutes, { prefix: '/api' })
  await app.register(customerGroupRoutes, { prefix: '/api' })
  await app.register(chainDeleteRoutes, { prefix: '/api' })
  await app.register(postingDraftRoutes, { prefix: '/api' })
  await app.register(bankRoutes, { prefix: '/api' })
  await app.register(coaRoutes, { prefix: '/api' })
  await app.register(importRoutes, { prefix: '/api' })
  await app.register(tallyLinkRoutes, { prefix: '/api' })
  await app.register(insightRoutes, { prefix: '/api' })
  await app.register(freezeRoutes, { prefix: '/api' })
  await app.register(contraRoutes, { prefix: '/api' })
  await app.register(intercoRoutes, { prefix: '/api' })
  await app.register(settleRoutes, { prefix: '/api' })
  await app.register(returnRoutes, { prefix: '/api' })
  await app.register(advanceRoutes, { prefix: '/api' })
  await app.register(relatedRoutes, { prefix: '/api' })
  await app.register(recurringRoutes, { prefix: '/api' })
  await app.register(amortizationRoutes, { prefix: '/api' })
  await app.register(openingRoutes, { prefix: '/api' })
  await app.register(assetRoutes, { prefix: '/api' })
  await app.register(portalRoutes, { prefix: '/api' })
  await app.register(appraisalRoutes, { prefix: '/api' })
  await app.register(projectRoutes, { prefix: '/api' })
  await app.register(departmentRoutes, { prefix: '/api' })
  await app.register(budgetRoutes, { prefix: '/api' })
  await app.register(paperRoutes, { prefix: '/api' })
  await app.register(ctaxRoutes, { prefix: '/api' })
  await app.register(serviceRoutes, { prefix: '/api' })
  await app.register(hrTimeRoutes, { prefix: '/api' })
  await app.register(eInvoiceRoutes, { prefix: '/api' })
  await app.register(eInvSendRoutes, { prefix: '/api' })
  await app.register(eInvReceiveRoutes, { prefix: '/api' })
  await app.register(claimRoutes, { prefix: '/api' })
  await app.register(recruitmentRoutes, { prefix: '/api' })
  await app.register(estimateRoutes, { prefix: '/api' })
  await app.register(crmPlusRoutes, { prefix: '/api' })
  await app.register(campaignRoutes, { prefix: '/api' })
  await app.register(messageRoutes, { prefix: '/api' })
  await app.register(ticketRoutes, { prefix: '/api' })
  await app.register(suggestionRoutes, { prefix: '/api' })
  await app.register(leadToolRoutes, { prefix: '/api' })
  await app.register(crmSetupRoutes, { prefix: '/api' })
  await app.register(customerMergeRoutes, { prefix: '/api' })
  await app.register(homeRoutes, { prefix: '/api' })
  await app.register(homeFigureRoutes, { prefix: '/api' })
  await app.register(bankFeedRoutes, { prefix: '/api' })
  await app.register(attachmentRoutes, { prefix: '/api' })
  await app.register(docNoteRoutes, { prefix: '/api' })
  await app.register(pictureRoutes, { prefix: '/api' })
  await app.register(reportDataRoutes, { prefix: '/api' })
  await app.register(searchRoutes, { prefix: '/api' })
  await app.register(salesmenRoutes, { prefix: '/api' })
  await app.register(salesGoalRoutes, { prefix: '/api' })
  await app.register(crmRoutes, { prefix: '/api' })
  await app.register(fxRoutes, { prefix: '/api' })
  await app.register(mcRoutes, { prefix: '/api' })
  await app.register(reportRoutes, { prefix: '/api' })
  await app.register(companyRoutes, { prefix: '/api' })
  await app.register(pricingRoutes, { prefix: '/api' })
  await app.register(bankingRoutes, { prefix: '/api' })
  await app.register(factoryResetRoutes, { prefix: '/api' })
  await app.register(backupRoutes, { prefix: '/api' })
  await app.register(procReportRoutes, { prefix: '/api' })
  await app.register(cashVatRoutes, { prefix: '/api' })
  await app.register(registerRoutes, { prefix: '/api' })
  await app.register(catReportRoutes, { prefix: '/api' })
  await app.register(assistRoutes, { prefix: '/api' })
  await app.register(readBillRoutes, { prefix: '/api' })
  await app.register(mailRoutes, { prefix: '/api' })
  await app.register(docWhatsAppRoutes, { prefix: '/api' })
  await app.register(recordRoutes, { prefix: '/api' })
  await app.register(processRoutes, { prefix: '/api' })
  if (opts.webDir ?? process.env.WEB_DIR) serveWeb(app, opts.webDir ?? process.env.WEB_DIR!)
  return app
}

const MUST_CHANGE_OK = new Set(['/api/auth/me', '/api/auth/change-password', '/api/auth/logout', '/api/auth/login', '/api/health'])
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; frame-src 'self' blob: data:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'"
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8' }
/** The screens (the server build of the frontend, npm run build:server) on the same origin as the API, so the session cookie works. */
function serveWeb(app: FastifyInstance, dir: string) {
  const root = path.resolve(dir)
  app.get('/*', async (req, reply) => {
    const url = decodeURIComponent((req.url.split('?')[0] || '/'))
    if (url.startsWith('/api/')) return reply.status(404).send({ error: 'not_found', message: 'No such API route.' })
    let file = path.resolve(root, '.' + (url === '/' ? '/index.html' : url))
    if (!file.startsWith(root + path.sep)) return reply.status(404).send()
    let found = false
    try { found = (await stat(file)).isFile() } catch { /* not a file */ }
    // a screen's address shared as a path (/finance/bills): the screens use #/ routes and relative assets,
    // so send the browser to /#/finance/bills, which also survives sign-in (UAT review F14)
    if (!found && /^\/[a-z][a-z0-9-]*(\/[a-z0-9-]+)*\/?$/.test(url)) return reply.redirect(`/#${url.replace(/\/$/, '')}`, 302)
    // a missing file (an old hashed bundle after a deploy, a mistyped image) is a 404, never the page with 200,
    // so a browser or cache cannot run HTML as a script (UAT retest R04)
    if (!found && (url.startsWith('/assets/') || path.extname(url))) return reply.status(404).header('cache-control', 'no-store').type('text/plain; charset=utf-8').send('Not found')
    if (!found) file = path.join(root, 'index.html')
    const ext = path.extname(file)
    reply.header('content-type', TYPES[ext] ?? 'application/octet-stream')
    // only the hashed bundles under /assets/ may be kept for a year; a fixed name such as favicon.svg or
    // apple-touch-icon.png changes content in place, so a browser re-checks it within the hour (old logo in the tab, 13 Dec)
    reply.header('cache-control', ext === '.html' ? 'no-cache' : url.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'public, max-age=3600')
    reply.header('x-content-type-options', 'nosniff')
    return reply.send(await readFile(file))
  })
}
