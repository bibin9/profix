import { randomUUID } from 'node:crypto'
import { constants as zlibConstants } from 'node:zlib'
import path from 'node:path'
import { readFile, stat } from 'node:fs/promises'
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify'
import cookie from '@fastify/cookie'
import compress from '@fastify/compress'
import { ZodError } from 'zod'
import type { Db } from './db.js'
import { HttpError, type Principal } from './access.js'
import { loadPrincipal, SESSION_COOKIE } from './session.js'
import { authRoutes } from './routes/auth.js'
import { orgRoutes } from './routes/org.js'
import { userRoutes } from './routes/users.js'
import { auditRoutes } from './routes/audit.js'
import { masterRoutes } from './routes/masters.js'
import { inventoryRoutes } from './routes/inventory.js'
import { purchaseRoutes } from './routes/purchase.js'
import { salesRoutes } from './routes/sales.js'
import { listRoutes } from './routes/lists.js'
import { bankRoutes } from './routes/banks.js'
import { coaRoutes } from './routes/coa.js'
import { importRoutes } from './routes/imports.js'
import { insightRoutes } from './routes/insights.js'
import { attachmentRoutes } from './routes/attachments.js'
import { reportDataRoutes } from './routes/reportData.js'
import { searchRoutes } from './routes/search.js'
import { salesmenRoutes } from './routes/salesmen.js'
import { fxRoutes } from './routes/fx.js'
import { crmRoutes } from './routes/crm.js'
import { contraRoutes } from './routes/contra.js'
import { intercoRoutes } from './routes/interco.js'
import { settleRoutes } from './routes/settle.js'
import { reportRoutes } from './routes/reports.js'
import { companyRoutes } from './routes/company.js'
import { pricingRoutes } from './routes/pricing.js'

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

  app.addHook('onRequest', async req => {
    const token = req.cookies[SESSION_COOKIE]
    req.principal = token ? await loadPrincipal(db, token) : null
  })

  // security headers on every response (security review S01, S03): HTTPS only once on HTTPS, no framing by other sites,
  // a referrer policy and no camera, microphone or location; the content policy is report-only until checked in use
  app.addHook('onSend', async (req, reply) => {
    reply.header('x-request-id', req.id)
    if (req.protocol === 'https') reply.header('strict-transport-security', 'max-age=31536000')
    reply.header('x-frame-options', 'SAMEORIGIN')
    reply.header('referrer-policy', 'strict-origin-when-cross-origin')
    reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=()')
    reply.header('content-security-policy-report-only', CSP)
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
    if (pgCode === '23505') return reply.status(409).send({ error: 'conflict', message: 'A record with this code already exists.' })
    if (pgCode === '23514') return reply.status(400).send({ error: 'bad_request', message: 'A value is outside what is allowed.' })
    if (pgCode === '23503') return reply.status(400).send({ error: 'bad_request', message: 'A linked record does not exist.' })
    app.log.error(err)
    const status = (err as { statusCode?: number }).statusCode
    if (status && status < 500) return reply.status(status).send({ error: 'bad_request', message: err instanceof Error ? err.message : 'Bad request' })
    return reply.status(500).send({ error: 'server_error', message: 'Something went wrong. It has been logged.' })
  })

  app.get('/api/health', async () => {
    await db.query('SELECT 1')
    // the deployed build, so a tester can see that the latest push is live
    return { ok: true, version: (process.env.RAILWAY_GIT_COMMIT_SHA ?? process.env.GIT_SHA ?? '').slice(0, 7) || undefined }
  })
  await app.register(authRoutes, { prefix: '/api/auth' })
  await app.register(orgRoutes, { prefix: '/api' })
  await app.register(userRoutes, { prefix: '/api' })
  await app.register(auditRoutes, { prefix: '/api' })
  await app.register(masterRoutes, { prefix: '/api' })
  await app.register(inventoryRoutes, { prefix: '/api' })
  await app.register(purchaseRoutes, { prefix: '/api' })
  await app.register(salesRoutes, { prefix: '/api' })
  await app.register(listRoutes, { prefix: '/api' })
  await app.register(bankRoutes, { prefix: '/api' })
  await app.register(coaRoutes, { prefix: '/api' })
  await app.register(importRoutes, { prefix: '/api' })
  await app.register(insightRoutes, { prefix: '/api' })
  await app.register(contraRoutes, { prefix: '/api' })
  await app.register(intercoRoutes, { prefix: '/api' })
  await app.register(settleRoutes, { prefix: '/api' })
  await app.register(attachmentRoutes, { prefix: '/api' })
  await app.register(reportDataRoutes, { prefix: '/api' })
  await app.register(searchRoutes, { prefix: '/api' })
  await app.register(salesmenRoutes, { prefix: '/api' })
  await app.register(crmRoutes, { prefix: '/api' })
  await app.register(fxRoutes, { prefix: '/api' })
  await app.register(reportRoutes, { prefix: '/api' })
  await app.register(companyRoutes, { prefix: '/api' })
  await app.register(pricingRoutes, { prefix: '/api' })
  if (opts.webDir ?? process.env.WEB_DIR) serveWeb(app, opts.webDir ?? process.env.WEB_DIR!)
  return app
}

const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; frame-src 'self' blob: data:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'"
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8' }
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
    if (!found) file = path.join(root, 'index.html')
    const ext = path.extname(file)
    reply.header('content-type', TYPES[ext] ?? 'application/octet-stream')
    reply.header('cache-control', ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable')
    reply.header('x-content-type-options', 'nosniff')
    return reply.send(await readFile(file))
  })
}
