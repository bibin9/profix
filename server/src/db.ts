import pg from 'pg'
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { HttpError } from './access.js'
import { maintenance, MAINTENANCE_MESSAGE } from './maintenance.js'
import { noteChanges, reading, ReadLimit, watchQueries } from './changes.js'

// NUMERIC stays a string (exact); money and quantities are handled with decimal.js (money.ts).
// DATE stays a plain YYYY-MM-DD string, never shifted by time zone.
pg.types.setTypeParser(1082, v => v)

export type Db = pg.Pool
export type Tx = pg.PoolClient

/**
 * Two connections:
 * - DATABASE_URL: the application role (profix_app). It does not own the tables, so row-level
 *   security keeps each company's rows apart.
 * - DATABASE_OWNER_URL: the owner, used only for migrations, grants and creating companies.
 */
export function createPool(url = process.env.DATABASE_URL): Db {
  if (!url) throw new Error('DATABASE_URL is not set')
  const pool = new pg.Pool({ connectionString: url, max: Number(process.env.PG_POOL_MAX ?? 20), connectionTimeoutMillis: 10_000 })
  // An idle connection dropped by the server (restart, failover) must not crash the process; the pool replaces it.
  pool.on('error', e => console.error('database connection lost:', e.message))
  pool.on('connect', watchQueries)
  readLimit.set(pool, new ReadLimit(Math.max(1, Math.floor((pool.options.max ?? 20) * 0.6))))
  return pool
}
/** Reading requests share a part of the pool, so a crowd reading its books never keeps a save waiting (changes.ts). */
const readLimit = new WeakMap<Db, ReadLimit>()

/*
 * Checks that must see a transaction's finished work (Workflow Studio 1B: the approval gates of posted documents): they run
 * after the caller's work and before it is committed, and one that throws undoes the whole transaction.
 */
export interface Closing { checks: (() => Promise<void>)[] }
const closing = new WeakMap<Tx, Closing>()
/** The transaction (or savepoint) open on this connection: a fresh one each time, so nothing is left over for the next. */
export function closingOf(tx: Tx): Closing {
  const c = closing.get(tx)
  if (!c) throw new Error('No transaction is open')
  return c
}
/** Run the work, then the checks it asked for (kept apart from those of a transaction around it). */
async function withChecks<T>(tx: Tx, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const outer = closing.get(tx), mine: Closing = { checks: [] }
  closing.set(tx, mine)
  try {
    const out = await fn(tx)
    for (const check of mine.checks) await check()
    return out
  } finally { if (outer) closing.set(tx, outer); else closing.delete(tx) }
}

/*
 * PostgreSQL rolls the whole transaction back on a deadlock (40P01) or a serialization failure (40001); nothing of it
 * is left, so the same work can be run again from BEGIN. Writes already lock rows in a fixed order so two of the same
 * kind of document cannot deadlock (inventory.ts, sales.ts, purchase.ts), but no one order covers every pair of
 * different documents, and under load the database still reports the odd deadlock, which used to surface as a 500.
 * A fresh top-level transaction is retried a few times with a short, growing, jittered back-off. A transaction joined
 * to an amend (ambient) is NOT retried here: it is a savepoint inside an already-open transaction holding locks, so the
 * amend as a whole decides. The caller's fn must do its work in the database alone (no outside side effect that a
 * re-run would repeat); every withTx/withCompany posting path does.
 */
const RETRYABLE_SQLSTATE = new Set(['40P01', '40001'])
export const isRetryableTxError = (e: unknown): boolean =>
  typeof (e as { code?: unknown } | null)?.code === 'string' && RETRYABLE_SQLSTATE.has((e as { code: string }).code)
const TX_MAX_RETRIES = 4

async function run<T>(db: Db, setup: (tx: Tx) => string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (maintenance.on) throw new HttpError(503, MAINTENANCE_MESSAGE, 'restoring')
  const reader = reading.getStore(), limit = reader && readLimit.get(db)
  if (reader && limit) await limit.take(reader)
  try {
    for (let attempt = 0; ; attempt++) {
      const tx = await db.connect()
      try {
        // BEGIN and the transaction's settings in one round trip (a simple query may hold several statements), since each
        // trip to the database costs its network latency (UAT 8 Dec: about 150 ms each)
        // PostgreSQL's own compiling of queries (jit) is off: it only pays off in queries of many seconds, and cost more than the
        // query itself here (performance report, 25 Dec: the alerts of Home 1.4 s with it, 0.6 s without)
        await tx.query(`BEGIN; SET LOCAL jit = off; ${setup(tx)}`)
        const out = await withChecks(tx, fn)
        await tx.query('COMMIT')
        return out
      } catch (e) {
        await tx.query('ROLLBACK').catch(() => {})
        if (attempt < TX_MAX_RETRIES && isRetryableTxError(e) && !ambient.getStore()) {
          // a short, growing, jittered wait lets the transactions that deadlocked take their turns instead of colliding again
          await new Promise(r => setTimeout(r, Math.round((attempt + 1) * 15 * (1 + Math.random()))))
          continue
        }
        throw e
      } finally {
        tx.release()
      }
    }
  } finally {
    if (reader && limit) limit.give(reader)
  }
}

/** One transaction with no company set: only sign-in functions are reachable through row security. */
export function withTx<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return run(db, () => `SELECT set_config('TimeZone', 'Asia/Dubai', true)`, fn)
}

/** One transaction scoped to a company: row-level security shows and accepts only its rows. */
/*
 * BR-105 (20 Dec), amending a posted document: the old posting is reversed and the new one posted in ONE transaction, all
 * or nothing. The amend opens the transaction and runs the document's own posting route inside it: while this store is
 * set (only in that call), a company transaction asked for by the route joins the open one as a savepoint, and the
 * document number of the amended document is given back once (numbering.ts). Nothing else ever sets it.
 */
export interface Ambient { companyId: string; tx: Tx; forced?: { series: string; no: string; used: boolean }
  /** The party and currency of the document being amended (null = the base currency): it may keep that currency. */
  kept?: { partyId: string; currency: string | null } }
export const ambient = new AsyncLocalStorage<Ambient>()
async function nested<T>(tx: Tx, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const sp = `sp_${randomUUID().replace(/-/g, '')}`
  await tx.query(`SAVEPOINT ${sp}`)
  try { const out = await withChecks(tx, fn); await tx.query(`RELEASE SAVEPOINT ${sp}`); return out } catch (e) { await tx.query(`ROLLBACK TO SAVEPOINT ${sp}`).catch(() => {}); throw e }
}

/** Work inside an open transaction that is undone alone when it fails, with its own closing checks (Workflow Studio 3B). */
export const savepoint = nested

export function withCompany<T>(db: Db, companyId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const a = ambient.getStore()
  if (a && a.companyId === companyId) return nested(a.tx, fn)
  return run(db, tx => `SELECT set_config('app.company_id', ${tx.escapeLiteral(companyId)}, true), set_config('TimeZone', 'Asia/Dubai', true)`, fn)
}

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

/** Every migration, in name order (also used to rebuild the tables when a system backup is restored). */
export async function migrationFiles(): Promise<{ name: string; sql: () => Promise<string> }[]> {
  return (await readdir(path.join(ROOT, 'migrations'))).filter(f => f.endsWith('.sql')).sort().map(name => ({ name, sql: () => readFile(path.join(ROOT, 'migrations', name), 'utf8') }))
}
export const readGrants = () => readFile(path.join(ROOT, 'db', 'grants.sql'), 'utf8')

/** Apply every migrations/*.sql not yet recorded, in name order, then re-apply db/grants.sql. Needs the owner connection. */
export async function migrate(owner: Db): Promise<string[]> {
  await owner.query(`CREATE TABLE IF NOT EXISTS schema_migration (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`)
  const done = new Set((await owner.query<{ name: string }>('SELECT name FROM schema_migration')).rows.map(r => r.name))
  const files = await migrationFiles()
  const applied: string[] = []
  for (const { name: f, sql: read } of files) {
    if (done.has(f)) continue
    const sql = await read()
    await withTx(owner, async tx => {
      await tx.query(sql)
      await tx.query('INSERT INTO schema_migration (name) VALUES ($1)', [f])
    })
    applied.push(f)
  }
  await ensureAppRole(owner)
  await owner.query(await readGrants())
  await noteChanges(owner)
  return applied
}

/** Create the application role if missing. Its password comes from APP_DB_PASSWORD. */
export async function ensureAppRole(owner: Db, password = process.env.APP_DB_PASSWORD ?? 'profix_app') {
  const r = await owner.query(`SELECT 1 FROM pg_roles WHERE rolname='profix_app'`)
  const pw = password.replace(/'/g, "''")
  if (!r.rowCount) await owner.query(`CREATE ROLE profix_app LOGIN PASSWORD '${pw}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`)
}

/** One read in a company-scoped transaction. */
export function cq<R extends pg.QueryResultRow = any>(db: Db, companyId: string, sql: string, params: unknown[] = []): Promise<pg.QueryResult<R>> {
  return withCompany(db, companyId, tx => tx.query<R>(sql, params))
}
