import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { rm } from 'node:fs/promises'
import { z } from 'zod'
import { withCompany } from '../db.js'
import { audit } from '../audit.js'
import { HttpError, badRequest, forbidden, notFound, type Principal } from '../access.js'
import { me } from '../app.js'
import { verifyPassword } from '../password.js'
import { signInFailed, signInGate, signInOk, sleep } from '../throttle.js'
import { buildCompanyExport, type CompanyExport } from '../companyExport.js'
import { requirePlatformAdmin } from '../platform.js'
import { backupsReady, checkBackup, freeBytes, KEEP, listBackups, log, nextDaily, readLog, restoreBackup, running, takeBackup } from '../systemBackup.js'

/** A finished zip waits this long for its download, which can be started once. */
const WAIT_MS = 10 * 60_000
const ready = new Map<string, CompanyExport & { companyId: string; userId: string; name: string }>()
const building = new Set<string>()

function ownerOfAll(p: Principal) {
  if (p.roleId !== 'owner') throw forbidden('Only an Owner can download the company data.')
  if (p.branches !== 'all') throw forbidden('Only an Owner of every branch can download the company data.')
}
const conflict = (m: string) => new HttpError(409, m, 'conflict')

export async function backupRoutes(app: FastifyInstance) {
  const db = app.db

  /* ---- one company's own data, for its Owner ---- */

  /** Who downloaded the company's data, and when (from the audit trail). */
  app.get('/company/export', async req => {
    const p = me(req); ownerOfAll(p)
    const r = await withCompany(db, p.companyId, tx => tx.query(
      `SELECT a.id::text AS id, a.at, coalesce(u.name, a.user_id) AS by, (a.after->>'records')::int AS records, (a.after->>'files')::int AS files, (a.after->>'bytes')::bigint::float8 AS bytes
         FROM audit_log a LEFT JOIN app_user u ON u.company_id=a.company_id AND u.id=a.user_id
        WHERE a.company_id=$1 AND a.action='company_data_download' ORDER BY a.id DESC LIMIT 20`, [p.companyId]))
    return { downloads: r.rows }
  })

  /** Make the zip. It is written in the audit trail before it can be fetched. */
  app.post('/company/export', async req => {
    const p = me(req); ownerOfAll(p)
    if (building.has(p.companyId)) throw conflict('A download of this company is already being prepared. Wait for it to finish.')
    if (building.size >= 2) throw conflict('The server is preparing other downloads. Try again in a minute.')
    building.add(p.companyId)
    try {
      const name = (await withCompany(db, p.companyId, tx => tx.query<{ name: string }>('SELECT name FROM company WHERE id=$1', [p.companyId]))).rows[0]!.name
      const made = await buildCompanyExport(db, p.companyId, name)
      try {
        await withCompany(db, p.companyId, tx => audit(tx, p, 'company_data_download', 'company', p.companyId, null, { name, records: made.rows, files: made.files, bytes: made.bytes }, req.ip))
      } catch (e) { await rm(made.dir, { recursive: true, force: true }); throw e }
      const id = randomUUID()
      const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' })
      ready.set(id, { ...made, companyId: p.companyId, userId: p.userId, name: `${name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'company'}-data-${day}.zip` })
      setTimeout(() => { if (ready.delete(id)) void rm(made.dir, { recursive: true, force: true }) }, WAIT_MS).unref()
      return { id, records: made.rows, files: made.files, bytes: made.bytes }
    } finally { building.delete(p.companyId) }
  })

  app.get<{ Params: { id: string } }>('/company/export/:id', async (req, reply) => {
    const p = me(req); ownerOfAll(p)
    const x = ready.get(req.params.id)
    if (!x || x.companyId !== p.companyId || x.userId !== p.userId) throw notFound('Download')
    ready.delete(req.params.id)
    const stream = createReadStream(x.file)
    stream.on('close', () => { void rm(x.dir, { recursive: true, force: true }) })
    reply.header('content-type', 'application/zip').header('content-length', x.bytes)
      .header('content-disposition', `attachment; filename="company-data.zip"; filename*=UTF-8''${encodeURIComponent(x.name)}`)
    return reply.send(stream)
  })

  /* ---- the whole database, for platform admins ---- */

  app.get('/platform/backups', async req => {
    requirePlatformAdmin(me(req))
    const [backups, entries, free] = await Promise.all([listBackups(), readLog(), freeBytes()])
    return {
      ready: backupsReady(), running: running.what, next: backupsReady() ? nextDaily(new Date()) : null, keep: KEEP, free,
      backups: backups.map(b => ({ id: b.id, kind: b.kind, by: b.by, takenAt: b.takenAt, seconds: b.seconds, companies: b.companies, rows: b.rows, bytes: b.bytes })),
      log: entries.slice(0, 20),
    }
  })

  /** Back up now: started here and finished in the background; the list shows when it is done. */
  app.post('/platform/backups', async (req, reply) => {
    const p = me(req); requirePlatformAdmin(p)
    if (!backupsReady()) throw conflict('No storage for backups is set up on this server.')
    if (running.what) throw conflict(`A ${running.what} is already running.`)
    await withCompany(db, p.companyId, tx => audit(tx, p, 'system_backup', 'system', 'backup', null, { name: 'System backup' }, req.ip))
    void takeBackup('manual', p.name).catch(() => { /* in the log the screen shows */ })
    return reply.status(202).send({ ok: true })
  })

  /** Restore: the admin's password again and the word RESTORE. Every company goes back to that moment. */
  app.post<{ Params: { id: string } }>('/platform/backups/:id/restore', async (req, reply) => {
    const p = me(req); requirePlatformAdmin(p)
    const b = z.object({ password: z.string().min(1).max(1024), confirm: z.string().max(50) }).parse(req.body)
    if (b.confirm.trim() !== 'RESTORE') throw badRequest('Type RESTORE to confirm.')
    if (!backupsReady()) throw conflict('No storage for backups is set up on this server.')
    if (running.what) throw conflict(`A ${running.what} is already running.`)
    const account = `${p.companyId}:${p.userId}`, gate = signInGate(req.ip, account)
    if ('refuse' in gate) throw new HttpError(429, 'Too many wrong passwords. Try again later.', 'rate_limited')
    if (gate.delayMs) await sleep(gate.delayMs)
    const good = await withCompany(db, p.companyId, async tx => {
      const r = await tx.query<{ password_hash: string }>('SELECT password_hash FROM app_user WHERE company_id=$1 AND id=$2', [p.companyId, p.userId])
      const ok = !!r.rows[0] && await verifyPassword(b.password, r.rows[0].password_hash)
      if (!ok) await audit(tx, p, 'system_restore_refused', 'system', req.params.id, null, { name: 'System backup', reason: 'wrong password' }, req.ip)
      return ok
    })
    if (!good) { await sleep(signInFailed(req.ip, account)); throw new HttpError(401, 'The password is not right.', 'bad_credentials') }
    signInOk(req.ip, account)
    const wrong = await checkBackup(req.params.id)
    if (wrong) { await log({ what: 'restore', ok: false, id: req.params.id.slice(0, 40), by: p.name, message: wrong }); throw conflict(wrong) }
    if (running.what) throw conflict(`A ${running.what} is already running.`)
    void restoreBackup(req.params.id, p.name).then(
      // the audit trail went back too, so the restore is written in it afterwards
      // (without the person when the backup is from before they were a user)
      () => {
        const write = (who: Parameters<typeof audit>[1]) => withCompany(db, p.companyId, tx => audit(tx, who, 'system_restore', 'system', req.params.id, null, { name: 'System backup', by: p.name }))
        return write(p).catch(() => write({ companyId: p.companyId, userId: null }))
      },
    ).catch(e => console.error('system restore:', (e as Error).message))
    return reply.status(202).send({ ok: true })
  })
}
