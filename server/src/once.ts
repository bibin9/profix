import { createHash } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { withCompany, type Db } from './db.js'
import { HttpError } from './access.js'

/*
 * A save is posted once (financial review 9 Dec): a double click, a weak connection or a retry after a timeout used to
 * post a second receipt, payment or invoice. The screens send an Idempotency-Key header with every change (one per
 * Save press, kept for its retries). The first request with a key records it before it runs. A repeat of the same
 * request gets the first answer back, marked Idempotent-Replay; a repeat with a different body is refused; a repeat
 * while the first is still running is told to wait. A request that fails gives its key back, so it can be tried again.
 * A request without the header (scripts, older screens) runs as before.
 */
const KEY = /^[A-Za-z0-9_-]{8,100}$/
const KEEP_DAYS = 7

interface Pending { companyId: string; userId: string; key: string; body?: string }

export function registerSaveOnce(app: FastifyInstance, db: Db) {
  const pending = new WeakMap<FastifyRequest, Pending>()
  const done = new WeakSet<FastifyRequest>()

  app.addHook('preHandler', async (req, reply) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return
    const raw = req.headers['idempotency-key']
    if (raw === undefined || !req.url.startsWith('/api/') || req.url.startsWith('/api/auth/')) return
    const key = Array.isArray(raw) ? raw[0]! : raw
    if (!KEY.test(key)) throw new HttpError(400, 'The save key is not valid. Reload the page and try again.', 'bad_request')
    const p = req.principal
    if (!p) return // the route answers 401 itself
    const hash = createHash('sha256').update(`${req.method} ${req.url}\n${JSON.stringify(req.body ?? null)}`).digest('hex')
    const found = await withCompany(db, p.companyId, async tx => {
      // old keys are cleared now and then (a key only matters for the minutes a retry can come in)
      if (Math.random() < 0.01) await tx.query(`DELETE FROM save_once WHERE company_id=$1 AND created_at < now() - make_interval(days => $2)`, [p.companyId, KEEP_DAYS])
      const ins = await tx.query(`INSERT INTO save_once (company_id, user_id, key, request_hash) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING key`,
        [p.companyId, p.userId, key, hash])
      if (ins.rowCount) return null
      return (await tx.query<{ request_hash: string; status: number | null; response: string | null }>(
        'SELECT request_hash, status, response FROM save_once WHERE company_id=$1 AND user_id=$2 AND key=$3', [p.companyId, p.userId, key])).rows[0] ?? null
    })
    if (!found) { pending.set(req, { companyId: p.companyId, userId: p.userId, key }); return }
    if (found.request_hash !== hash) throw new HttpError(409, 'This save key was already used for a different request. Reload the page and try again.', 'conflict')
    if (found.status == null) throw new HttpError(409, 'This save is still being processed. Check the list before you try again.', 'in_progress')
    reply.header('idempotent-replay', 'true').code(found.status).type('application/json; charset=utf-8')
    return reply.send(found.response ?? '')
  })

  // the answer as it will be sent (before compression), kept for a repeat
  app.addHook('preSerialization', async (req, _reply, payload) => {
    const w = pending.get(req)
    if (w) w.body = JSON.stringify(payload ?? null)
    return payload
  })

  const finish = async (req: FastifyRequest, status: number) => {
    const w = pending.get(req)
    if (!w || done.has(req)) return
    done.add(req)
    try {
      await withCompany(db, w.companyId, tx => status < 400
        ? tx.query('UPDATE save_once SET status=$4, response=$5 WHERE company_id=$1 AND user_id=$2 AND key=$3', [w.companyId, w.userId, w.key, status, w.body ?? ''])
        // nothing was saved: the key is given back so the same save can be tried again
        : tx.query('DELETE FROM save_once WHERE company_id=$1 AND user_id=$2 AND key=$3', [w.companyId, w.userId, w.key]))
    } catch (e) {
      // the key stays "being processed": a repeat is refused rather than posted twice
      req.log.error(e)
    }
  }
  // the answer is recorded before it is sent, so a repeat that arrives the moment the first answer is out gets that
  // answer, not "still being processed"
  app.addHook('onSend', async (req, reply, payload) => { await finish(req, reply.statusCode); return payload })
  // if the caller goes away first, the answer is still recorded when the work finishes; if it never finishes, the key
  // stays "being processed" and a repeat is refused rather than posted twice
  app.addHook('onResponse', async (req, reply) => finish(req, reply.statusCode))
}
