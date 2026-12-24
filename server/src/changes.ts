import { AsyncLocalStorage } from 'node:async_hooks'
import type pg from 'pg'
import type { Db, Tx } from './db.js'

/*
 * What changed since the screens last read the books (performance test, 24 Dec). After every save the screens read about
 * a hundred lists again, although a save changes a handful of them. Two things let them read only those again:
 *
 * 1. Every table notes, once per transaction, that it was changed (table change_log, written by a trigger on each table,
 *    so no route has to remember to say so, and a table added later is covered by the next migration run).
 * 2. A list the screens keep says which tables it was made from: every query of such a request is looked at, and the
 *    tables it names go back in a header.
 *
 * The screens then ask GET /books/changes and read again only the lists made from a table that changed since. Anything
 * unsure (a table without the trigger, an answer made from no table) is simply not kept by the screens, as before.
 */

/** Header a screen sends for a list it may keep, and the one that names the tables the list was made from. */
export const KEEP_HEADER = 'x-books-keep'
export const TABLES_HEADER = 'x-books-tables'
/** Tables no list of the books is made from, written by nearly every request: not worth noting. */
const NOT_NOTED = ['change_log', 'schema_migration', 'audit_log', 'session', 'save_once', 'mail_log', 'notification_outbox']
/** A change in one of these is a change to every list: documents hidden by row security, and the setup the server keeps in memory. */
export const EVERY_LIST = ['hidden_doc', 'process_template', 'process_version', 'process_snapshot']

/** A request's reading of the books: the tables its queries named, and its place among the readers (readLimit below). */
export interface Reading { tables: Set<string>; sql: Set<string>; places: number; keep: boolean }
export const reading = new AsyncLocalStorage<Reading>()

/* ---- the notes ---- */

/** Put the trigger on every table that has none yet. One short transaction per table, so a running server is not held up. */
export async function noteChanges(owner: Db): Promise<void> {
  const r = await owner.query<{ t: string }>(
    `SELECT c.relname AS t FROM pg_class c WHERE c.relkind IN ('r','p') AND c.relnamespace='public'::regnamespace AND NOT c.relispartition AND c.relname <> ALL($1)
        AND NOT EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid=c.oid AND g.tgname='note_change') ORDER BY 1`, [NOT_NOTED])
  for (const { t } of r.rows) {
    await owner.query(`SET lock_timeout='5s'; CREATE TRIGGER note_change AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "${t.replace(/"/g, '""')}" FOR EACH STATEMENT EXECUTE FUNCTION note_change(); RESET lock_timeout`)
      // a table in use at that moment gets its trigger at the next start; until then its lists are read again each time
      .catch(e => console.error(`changes of ${t} are not noted yet:`, (e as Error).message))
  }
}

export interface Changes { cursor: string; today: string; all?: true; tables: Record<string, string> }
/** The tables changed by transactions that were not finished at `since` (a cursor from an earlier answer), each with its latest one. */
export async function changesSince(tx: Tx, companyId: string, since: string | null): Promise<Changes> {
  const now = (await tx.query<{ cursor: string; top: string; today: string }>(
    `SELECT pg_snapshot_xmin(pg_current_snapshot())::text AS cursor, pg_snapshot_xmax(pg_current_snapshot())::text AS top, to_char(now(), 'YYYY-MM-DD') AS today`)).rows[0]!
  const base = { cursor: now.cursor, today: now.today }
  // no cursor yet, or one from another database (restored since): everything counts as changed
  if (since === null || BigInt(since) > BigInt(now.top)) return { ...base, all: true, tables: {} }
  // READ COMMITTED gives this query a later snapshot than the one above; a change seen only here is read again next time as well
  const r = await tx.query<{ tbl: string; xid: string }>(
    `SELECT tbl, max(xid)::text AS xid FROM change_log WHERE company IN ($1, '') AND xid >= $2::xid8 GROUP BY tbl`, [companyId, since])
  const tables = Object.fromEntries(r.rows.map(x => [x.tbl, x.xid]))
  return EVERY_LIST.some(t => t in tables) ? { ...base, all: true, tables: {} } : { ...base, tables }
}

/* ---- the tables a request reads ---- */

/** What the database has: the tables whose changes are noted, all others, and the tables each SQL function of ours reads. */
interface Known { noted: Set<string>; tables: Set<string>; functions: Map<string, string[]> }
const words = (sql: string) => new Set(sql.replace(/\.\s*[a-z_][a-z_0-9]*/gi, ' ').toLowerCase().match(/[a-z_][a-z_0-9]*/g) ?? [])
async function readKnown(db: Db): Promise<Known> {
  const t = await db.query<{ t: string; noted: boolean }>(
    `SELECT c.relname AS t, EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid=c.oid AND g.tgname='note_change') AS noted
       FROM pg_class c WHERE c.relkind IN ('r','p','v','m') AND c.relnamespace='public'::regnamespace`)
  const tables = new Set(t.rows.map(x => x.t))
  const f = await db.query<{ name: string; src: string }>(
    `SELECT p.proname AS name, p.prosrc AS src FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.prorettype <> 'trigger'::regtype
        AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid=p.oid AND d.deptype='e')`)
  const functions = new Map<string, string[]>()
  for (const x of f.rows) functions.set(x.name, [...(functions.get(x.name) ?? []), ...[...words(x.src)].filter(w => tables.has(w))])
  return { noted: new Set(t.rows.filter(x => x.noted).map(x => x.t)), tables, functions }
}
const known = new WeakMap<Db, Promise<Known>>()
const bySql = new WeakMap<Known, Map<string, string[]>>()
/** The tables of the request's queries, or null when its answer must not be kept: it read none, or one whose changes are not noted.
 *  Every table name in a query counts, also where it only happens to be a column: one too many costs a read, one too few a stale list. */
export async function tablesRead(db: Db, r: Reading): Promise<string[] | null> {
  let k = known.get(db)
  if (!k) { k = readKnown(db); known.set(db, k); k.catch(() => known.delete(db)) }
  const kn = await k
  const seen = bySql.get(kn) ?? new Map<string, string[]>(); bySql.set(kn, seen)
  const out = new Set(r.tables)
  for (const sql of r.sql) {
    let t = seen.get(sql)
    if (!t) {
      t = [...words(sql)].flatMap(w => [...(kn.tables.has(w) ? [w] : []), ...(kn.functions.get(w) ?? [])])
      if (seen.size < 5000) seen.set(sql, t)
    }
    for (const x of t) out.add(x)
  }
  if (!out.size || [...out].some(t => !kn.noted.has(t))) return null
  return [...out].sort()
}
/** Look at every query sent on this connection while a request that may be kept is answered. */
export function watchQueries(client: pg.PoolClient) {
  const query = client.query
  client.query = function (this: pg.PoolClient, ...args: unknown[]) {
    const r = reading.getStore()
    if (r?.keep) { const a = args[0]; const sql = typeof a === 'string' ? a : (a as { text?: string } | null)?.text; if (sql) r.sql.add(sql) }
    return (query as (...a: unknown[]) => unknown).apply(this, args)
  } as typeof client.query
}

/* ---- room for saves while many people read ---- */

/** At most this many connections at once go to requests that only read; the others stay free for saving, approving and signing in. */
export class ReadLimit {
  private taken = 0
  private readonly queue: (() => void)[] = []
  constructor(private readonly most: number) {}
  /** A request that holds a place already takes no second one (it could otherwise wait for itself). */
  async take(r: Reading): Promise<void> {
    if (r.places++ > 0) return
    if (this.taken < this.most) { this.taken++; return }
    await new Promise<void>(go => this.queue.push(go))
  }
  give(r: Reading): void {
    if (--r.places > 0) return
    const next = this.queue.shift()
    if (next) next(); else this.taken--
  }
}
