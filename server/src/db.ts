import pg from 'pg'
import { readdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

export type Db = pg.Pool
export type Tx = pg.PoolClient

export function createPool(url = process.env.DATABASE_URL): Db {
  if (!url) throw new Error('DATABASE_URL is not set')
  return new pg.Pool({ connectionString: url, max: 10 })
}

/** Run fn inside one database transaction; roll back on any error. */
export async function withTx<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const tx = await db.connect()
  try {
    await tx.query('BEGIN')
    const out = await fn(tx)
    await tx.query('COMMIT')
    return out
  } catch (e) {
    await tx.query('ROLLBACK').catch(() => {})
    throw e
  } finally {
    tx.release()
  }
}

const MIGRATIONS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations')

/** Apply every migrations/*.sql not yet recorded, in name order, each in its own transaction. */
export async function migrate(db: Db): Promise<string[]> {
  await db.query(`CREATE TABLE IF NOT EXISTS schema_migration (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`)
  const done = new Set((await db.query<{ name: string }>('SELECT name FROM schema_migration')).rows.map(r => r.name))
  const files = (await readdir(MIGRATIONS)).filter(f => f.endsWith('.sql')).sort()
  const applied: string[] = []
  for (const f of files) {
    if (done.has(f)) continue
    const sql = await readFile(path.join(MIGRATIONS, f), 'utf8')
    await withTx(db, async tx => {
      await tx.query(sql)
      await tx.query('INSERT INTO schema_migration (name) VALUES ($1)', [f])
    })
    applied.push(f)
  }
  return applied
}
