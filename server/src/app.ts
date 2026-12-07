import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify'
import cookie from '@fastify/cookie'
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
import { importRoutes } from './routes/imports.js'
import { insightRoutes } from './routes/insights.js'
import { contraRoutes } from './routes/contra.js'
import { reportRoutes } from './routes/reports.js'

declare module 'fastify' {
  interface FastifyRequest { principal: Principal | null }
  interface FastifyInstance { db: Db }
}

/** The signed-in user, or a 401. */
export function me(req: FastifyRequest): Principal {
  if (!req.principal) throw new HttpError(401, 'Please sign in.', 'unauthenticated')
  return req.principal
}

export async function buildApp(db: Db, opts: { logger?: boolean } = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ?? false, trustProxy: true, bodyLimit: 2 * 1024 * 1024 })
  app.decorate('db', db)
  await app.register(cookie)
  app.decorateRequest('principal', null)

  app.addHook('onRequest', async req => {
    const token = req.cookies[SESSION_COOKIE]
    req.principal = token ? await loadPrincipal(db, token) : null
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
    return { ok: true }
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
  await app.register(importRoutes, { prefix: '/api' })
  await app.register(insightRoutes, { prefix: '/api' })
  await app.register(contraRoutes, { prefix: '/api' })
  await app.register(reportRoutes, { prefix: '/api' })
  return app
}
