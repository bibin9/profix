import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { appendFile, mkdir, readdir, readFile, rename, rm, statfs, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createGunzip, createGzip } from 'node:zlib'
import pg from 'pg'
import { from as copyFrom, to as copyTo } from 'pg-copy-streams'
import { createPool, migrationFiles, readGrants } from './db.js'
import { noteChanges } from './changes.js'
import { maintenance } from './maintenance.js'
import { forgetSetup } from './process/engine.js'

/**
 * System backups (1 Jan 2027): every company's data, for platform admins only. A backup is a folder in BACKUP_DIR (or in the
 * volume attached on Railway): one compressed file per table, all read at one moment, and manifest.json with the rows and the
 * checksum of each file. There is no way to download one from the screens, since it holds the books of every company.
 *
 * A restore checks the files, keeps a backup of what is there now, builds the tables again as they were when the backup was
 * taken, loads the rows and then runs the migrations that came later: all in one transaction, so it happens completely or not
 * at all. Sign-ins are not part of a backup, so everybody signs in again afterwards.
 */
export type BackupKind = 'automatic' | 'manual' | 'before_restore'
export interface Manifest {
  id: string; kind: BackupKind; by: string; takenAt: string; seconds: number; companies: number; rows: number; bytes: number
  migrations: string[]
  tables: { name: string; columns: string[]; rows: number; bytes: number; sha256: string }[]
  sequences: { name: string; value: string }[]
}
export interface LogEntry { at: string; what: 'backup' | 'restore'; ok: boolean; kind?: BackupKind; id?: string; by: string; message?: string }

/** Written by every request or only useful for a moment: the table is in a backup, its rows are not. */
const NO_ROWS = ['session', 'save_once', 'change_log']
/** How many of each kind are kept; older ones are removed after a new one is complete. */
export const KEEP: Record<BackupKind, number> = { automatic: 14, manual: 10, before_restore: 5 }
/** The daily backup is taken at 2 AM in Dubai (UTC+4, no summer time). */
const DAILY_HOUR_UTC = 22
const LOCK = 7_216_001
const ID = /^SB-\d{14}-[0-9a-f]{6}$/

/** Where backups are kept: a place that outlives a deploy, or null when none is set up. */
export function backupDir(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.BACKUP_DIR?.trim()) return env.BACKUP_DIR.trim()
  return env.RAILWAY_VOLUME_MOUNT_PATH?.trim() ? path.join(env.RAILWAY_VOLUME_MOUNT_PATH.trim(), 'profix-backups') : null
}
export const backupsReady = () => !!backupDir() && !!process.env.DATABASE_OWNER_URL
const dirOrThrow = () => { const d = backupDir(); if (!d) throw new Error('No storage for backups is set up on this server.'); return d }

/** What is running now, for the screen; one at a time. */
export const running: { what: 'backup' | 'restore' | null } = { what: null }

const q = (s: string) => `"${s.replace(/"/g, '""')}"`
const TABLES = `SELECT c.relname AS name, array_agg(a.attname::text ORDER BY a.attnum) AS columns
  FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped AND a.attgenerated=''
 WHERE c.relkind='r' AND c.relnamespace='public'::regnamespace GROUP BY 1 ORDER BY 1`

async function connectOwner(): Promise<pg.Client> {
  const url = process.env.DATABASE_OWNER_URL
  if (!url) throw new Error('DATABASE_OWNER_URL is not set on this server.')
  const c = new pg.Client({ connectionString: url })
  c.on('error', e => console.error('backup connection lost:', e.message))
  await c.connect()
  return c
}

export async function log(e: Omit<LogEntry, 'at'>) {
  const line = { at: new Date().toISOString(), ...e }
  if (!e.ok) console.error(`system ${e.what} failed:`, e.message)
  await appendFile(path.join(dirOrThrow(), 'log.jsonl'), `${JSON.stringify(line)}\n`).catch(x => console.error('the backup log could not be written:', (x as Error).message))
}
export async function readLog(): Promise<LogEntry[]> {
  const dir = backupDir(); if (!dir) return []
  const text = await readFile(path.join(dir, 'log.jsonl'), 'utf8').catch(() => '')
  return text.split('\n').filter(Boolean).flatMap(l => { try { return [JSON.parse(l) as LogEntry] } catch { return [] } }).reverse()
}
async function manifestOf(id: string): Promise<Manifest | null> {
  if (!ID.test(id)) return null
  try { return JSON.parse(await readFile(path.join(dirOrThrow(), id, 'manifest.json'), 'utf8')) as Manifest } catch { return null }
}
export async function listBackups(): Promise<Manifest[]> {
  const dir = backupDir(); if (!dir) return []
  const names = (await readdir(dir).catch(() => [] as string[])).filter(n => ID.test(n))
  return (await Promise.all(names.map(manifestOf))).filter(m => m !== null).sort((a, b) => b.takenAt.localeCompare(a.takenAt))
}
export async function freeBytes(): Promise<number | null> {
  const dir = backupDir(); if (!dir) return null
  try { await mkdir(dir, { recursive: true }); const s = await statfs(dir); return s.bavail * s.bsize } catch { return null }
}

/** The checksum and size of what passes through. */
function meter() {
  const hash = createHash('sha256'); let bytes = 0
  const t = new Transform({ transform(chunk: Buffer, _e, done) { hash.update(chunk); bytes += chunk.length; done(null, chunk) } })
  return { t, end: () => ({ sha256: hash.digest('hex'), bytes }) }
}

async function write(client: pg.Client, kind: BackupKind, by: string): Promise<Manifest> {
  const dir = dirOrThrow()
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const started = Date.now(), takenAt = new Date(started).toISOString()
  const id = `SB-${takenAt.slice(0, 19).replace(/[-:T]/g, '')}-${randomUUID().slice(0, 6)}`
  // written beside the finished ones and renamed at the end, so a half-written backup never looks like a good one
  const part = path.join(dir, `${id}.part`)
  await mkdir(part, { mode: 0o700 })
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const found = (await client.query<{ name: string; columns: string[] }>(TABLES)).rows
    const tables: Manifest['tables'] = []
    for (const t of found) {
      if (NO_ROWS.includes(t.name)) continue
      const m = meter()
      const out = client.query(copyTo(`COPY public.${q(t.name)} (${t.columns.map(q).join(',')}) TO STDOUT`))
      await pipeline(out, createGzip({ level: 6 }), m.t, createWriteStream(path.join(part, `${t.name}.copy.gz`), { mode: 0o600 }))
      tables.push({ name: t.name, columns: t.columns, rows: out.rowCount, ...m.end() })
    }
    const sequences = (await client.query<{ name: string; value: string }>(
      `SELECT sequencename AS name, last_value::text AS value FROM pg_sequences WHERE schemaname='public' AND last_value IS NOT NULL ORDER BY 1`)).rows
    const migrations = (await client.query<{ name: string }>('SELECT name FROM public.schema_migration ORDER BY name')).rows.map(r => r.name)
    await client.query('COMMIT')
    const manifest: Manifest = { id, kind, by, takenAt, seconds: Math.round((Date.now() - started) / 100) / 10, companies: tables.find(t => t.name === 'company')?.rows ?? 0,
      rows: tables.reduce((s, t) => s + t.rows, 0), bytes: tables.reduce((s, t) => s + t.bytes, 0), migrations, tables, sequences }
    await writeFile(path.join(part, 'manifest.json'), JSON.stringify(manifest), { mode: 0o600 })
    await rename(part, path.join(dir, id))
    return manifest
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {})
    await rm(part, { recursive: true, force: true }).catch(() => {})
    throw e
  }
}
async function prune() {
  const all = await listBackups()
  for (const kind of Object.keys(KEEP) as BackupKind[])
    for (const old of all.filter(b => b.kind === kind).slice(KEEP[kind])) await rm(path.join(dirOrThrow(), old.id), { recursive: true, force: true })
  // what a stopped server left half written
  for (const n of await readdir(dirOrThrow())) if (/^SB-.*\.part$/.test(n)) await rm(path.join(dirOrThrow(), n), { recursive: true, force: true })
}

/** One backup or restore at a time, on this server and on any other server of the same database. */
async function alone<T>(what: 'backup' | 'restore', fn: (client: pg.Client) => Promise<T>): Promise<T> {
  if (running.what) throw new Error(`A ${running.what} is already running.`)
  running.what = what
  let client: pg.Client | null = null
  try {
    client = await connectOwner()
    if (!(await client.query<{ ok: boolean }>('SELECT pg_try_advisory_lock($1) AS ok', [LOCK])).rows[0]!.ok) throw new Error('A backup or restore is already running on another server.')
    return await fn(client)
  } finally {
    await client?.end().catch(() => {})
    running.what = null
  }
}

export async function takeBackup(kind: BackupKind, by: string): Promise<Manifest> {
  try {
    const m = await alone('backup', c => write(c, kind, by))
    await log({ what: 'backup', ok: true, kind, id: m.id, by })
    await prune().catch(e => console.error('removing old backups failed:', (e as Error).message))
    return m
  } catch (e) {
    await log({ what: 'backup', ok: false, kind, by, message: (e as Error).message })
    throw e
  }
}

/** Why this backup cannot be restored here, or null when it can. Reads every file, so a damaged one is found before anything is changed. */
export async function checkBackup(id: string): Promise<string | null> {
  const m = await manifestOf(id)
  if (!m) return 'This backup was not found.'
  const files = new Set((await migrationFiles()).map(f => f.name))
  if (m.migrations.some(x => !files.has(x))) return 'This backup was taken by another version of PROfixs, so it cannot be restored here.'
  for (const t of m.tables) {
    const hash = createHash('sha256')
    try { for await (const chunk of createReadStream(path.join(dirOrThrow(), id, `${t.name}.copy.gz`))) hash.update(chunk as Buffer) } catch { return `This backup is not complete: the file of ${t.name} is missing.` }
    if (hash.digest('hex') !== t.sha256) return `This backup is damaged: the file of ${t.name} has changed.`
  }
  return null
}

async function load(client: pg.Client, m: Manifest) {
  const files = await migrationFiles(), had = new Set(m.migrations)
  await client.query(`BEGIN; SET LOCAL lock_timeout='30s'`)
  try {
    if (!(await client.query<{ s: boolean }>('SELECT rolsuper AS s FROM pg_roles WHERE rolname=current_user')).rows[0]?.s) throw new Error('The database user of DATABASE_OWNER_URL must be a superuser to restore.')
    // work begun before the server stopped taking requests is waited for, and nothing else can start
    const now = (await client.query<{ name: string }>(TABLES)).rows
    await client.query(`LOCK TABLE ${now.map(t => `public.${q(t.name)}`).join(',')} IN ACCESS EXCLUSIVE MODE`)
    // today's tables are moved aside, not dropped: dropping and building in one transaction takes twice the locks
    await client.query('DROP SCHEMA IF EXISTS before_restore CASCADE')
    await client.query('ALTER SCHEMA public RENAME TO before_restore')
    await client.query('CREATE SCHEMA public; GRANT USAGE ON SCHEMA public TO PUBLIC; ALTER EXTENSION pg_trgm SET SCHEMA public; SET LOCAL search_path = public')
    await client.query('CREATE TABLE schema_migration (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())')
    for (const f of files) if (had.has(f.name)) await client.query(await f.sql())
    const built = (await client.query<{ name: string }>(TABLES)).rows.map(t => t.name)
    const unknown = m.tables.filter(t => !built.includes(t.name))
    if (unknown.length) throw new Error(`The backup has tables this version does not know: ${unknown.map(t => t.name).join(', ')}.`)
    // rows go in as they were: no trigger and no order between tables
    await client.query(`SET LOCAL session_replication_role = replica; TRUNCATE ${built.map(q).join(',')}`)
    for (const t of m.tables) {
      const into = client.query(copyFrom(`COPY public.${q(t.name)} (${t.columns.map(q).join(',')}) FROM STDIN`))
      await pipeline(createReadStream(path.join(dirOrThrow(), m.id, `${t.name}.copy.gz`)), createGunzip(), into)
      if (into.rowCount !== t.rows) throw new Error(`${t.name}: ${into.rowCount} of ${t.rows} rows were loaded.`)
    }
    for (const s of m.sequences) await client.query('SELECT setval(to_regclass($1), $2::bigint)', [`public.${q(s.name)}`, s.value])
    await client.query('SET LOCAL session_replication_role = origin')
    for (const f of files) if (!had.has(f.name)) { await client.query(await f.sql()); await client.query('INSERT INTO schema_migration (name) VALUES ($1)', [f.name]) }
    await client.query(await readGrants())
    // every list a browser kept from before is read again (changes.ts)
    await client.query(`INSERT INTO change_log (xid, company, tbl) VALUES (pg_current_xact_id(), '', 'process_template')`)
    await client.query('COMMIT')
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {})
    throw e
  }
}

/** Put the whole database back as it was. The caller has checked the person, their password and the backup. */
export async function restoreBackup(id: string, by: string, waitMs = 2000): Promise<void> {
  try {
    const m = await manifestOf(id)
    if (!m) throw new Error('This backup was not found.')
    await alone('restore', async client => {
      maintenance.on = true
      try {
        await new Promise(r => setTimeout(r, waitMs))
        const kept = await write(client, 'before_restore', by)
        await log({ what: 'backup', ok: true, kind: 'before_restore', id: kept.id, by })
        await load(client, m)
        await client.query('DROP SCHEMA IF EXISTS before_restore CASCADE').catch(e => console.error('the tables from before the restore are still there:', (e as Error).message))
        const owner = createPool(process.env.DATABASE_OWNER_URL)
        try { await noteChanges(owner) } finally { await owner.end() }
        forgetSetup()
      } finally { maintenance.on = false }
    })
    await log({ what: 'restore', ok: true, id, by })
    await prune().catch(e => console.error('removing old backups failed:', (e as Error).message))
  } catch (e) {
    await log({ what: 'restore', ok: false, id, by, message: (e as Error).message })
    throw e
  }
}

/** Is the daily backup due? Once after each 2 AM (Dubai); after a failure it is tried again an hour later. */
export function dailyDue(now: Date, backups: Pick<Manifest, 'kind' | 'takenAt'>[], entries: LogEntry[]): boolean {
  const at = new Date(now); at.setUTCHours(DAILY_HOUR_UTC, 0, 0, 0)
  if (at > now) at.setUTCDate(at.getUTCDate() - 1)
  if (backups.some(b => b.kind === 'automatic' && new Date(b.takenAt) >= at)) return false
  return !entries.some(e => e.what === 'backup' && e.kind === 'automatic' && !e.ok && now.getTime() - new Date(e.at).getTime() < 3600_000)
}
/** When the next daily backup is taken. */
export function nextDaily(now: Date): string {
  const at = new Date(now); at.setUTCHours(DAILY_HOUR_UTC, 0, 0, 0)
  if (at <= now) at.setUTCDate(at.getUTCDate() + 1)
  return at.toISOString()
}
export async function dailyTick(now = new Date()): Promise<void> {
  if (!backupsReady() || running.what) return
  if (dailyDue(now, await listBackups(), await readLog())) await takeBackup('automatic', 'PROfixs')
}
