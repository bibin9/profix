import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import { unzipSync, strFromU8 } from 'fflate'
import { setup, login, PW } from './helpers.js'
import type { Db } from '../src/db.js'
import { withCompany } from '../src/db.js'
import { syncAdmin } from '../src/admin-sync.js'
import { SECRET_COLUMN } from '../src/companyExport.js'
import { isPlatformAdmin } from '../src/platform.js'
import { maintenance } from '../src/maintenance.js'
import { backupDir, dailyDue, KEEP, listBackups, nextDaily, readLog, restoreBackup, running, takeBackup, type LogEntry } from '../src/systemBackup.js'

let app: FastifyInstance, teardown: () => Promise<void>, owner: Db, db: Db, dir: string
const OWNER = 'layla@marwacoast.example', ADMIN = 'admin@marwacoast.example', SAM = 'sam@sister.example', SAM_PW = 'Harbour-lamp-2026'
const OTHERS = ['arjun', 'aisha', 'yousuf', 'mariam'].map(n => `${n}@marwacoast.example`)
before(async () => {
  ;({ app, owner, db, teardown } = await setup())
  process.env.ADMIN_PASSWORD = PW; await syncAdmin(owner); delete process.env.ADMIN_PASSWORD
  dir = await mkdtemp(path.join(tmpdir(), 'profix-backup-test-'))
  const o = owner.options as { connectionString?: string }
  process.env.DATABASE_OWNER_URL = o.connectionString
  process.env.PLATFORM_ADMINS = 'marwa:u-admin'
})
after(async () => { delete process.env.BACKUP_DIR; delete process.env.PLATFORM_ADMINS; delete process.env.DATABASE_OWNER_URL; await teardown?.(); await rm(dir, { recursive: true, force: true }) })

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const post = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const one = async (sql: string) => (await owner.query(sql)).rows[0]
const idle = async () => { for (let i = 0; i < 600 && (running.what || maintenance.on); i++) await new Promise(r => setTimeout(r, 100)); await new Promise(r => setTimeout(r, 200)) }

/* ---- the company's own data ---- */

test('company download: every list of this company, nothing of another, no secrets, and it is in the audit trail', async () => {
  const o = await login(app, OWNER)
  const sister = await post('/api/companies', { name: 'Marwa Sister Co', owner: { name: 'Sam', email: SAM, password: SAM_PW } }, o)
  assert.equal(sister.statusCode, 200, sister.body)
  await owner.query(`INSERT INTO party (company_id, id, code, name, kind) VALUES ('marwa-sister-co','zz-other','ZZ1','SISTER ONLY CUSTOMER','customer'), ('marwa','zz-f','ZZ2','=HYPERLINK("http://x")','customer')`)
  const made = await post('/api/company/export', {}, o)
  assert.equal(made.statusCode, 200, made.body)
  const file = await get(`/api/company/export/${made.json().id}`, o)
  assert.equal(file.statusCode, 200)
  assert.match(String(file.headers['content-disposition']), /Marwa-Coast-Trading-LLC-data-\d{4}-\d\d-\d\d\.zip/)
  const zip = unzipSync(file.rawPayload), names = Object.keys(zip)
  const text = names.map(n => strFromU8(zip[n]!)).join('\n')
  for (const n of ['Customers and suppliers/Customers and suppliers.csv', 'Items and stock/Items.csv', 'Items and stock/Stock movements.csv', 'Company setup/Chart of accounts.csv', 'Contents.csv']) assert.ok(names.includes(n), `${n} in ${names.join(', ')}`)
  const parties = Number((await one(`SELECT count(*) n FROM party WHERE company_id='marwa'`)).n)
  assert.match(strFromU8(zip['Contents.csv']!), new RegExp(`Customers and suppliers\\.csv",${parties}\\n`))
  assert.ok(!text.includes('SISTER ONLY CUSTOMER'), 'another company')
  assert.ok(text.includes(`'=HYPERLINK`), 'a formula stays text')
  const hash = (await one(`SELECT password_hash h FROM app_user WHERE company_id='marwa' AND id='u-admin'`)).h
  assert.ok(!text.includes(hash), 'no password hashes')
  for (const n of names) assert.ok(!SECRET_COLUMN.test(strFromU8(zip[n]!).split('\n')[0]!.toLowerCase().replace(/[" ]/g, '_').replace(/,/g, '_')), `secret column in ${n}`)
  assert.equal((await get(`/api/company/export/${made.json().id}`, o)).statusCode, 404, 'one download')
  const row = await one(`SELECT user_id, after FROM audit_log WHERE company_id='marwa' AND action='company_data_download'`)
  assert.equal(row.after.records, made.json().records)
  assert.equal((await get('/api/company/export', o)).json().downloads.length, 1)
  // the sister's Owner gets the sister's data, and neither this company's list of downloads nor its zip
  const s = await login(app, SAM, SAM_PW)
  const again = await post('/api/company/export', {}, o)
  assert.equal((await get(`/api/company/export/${again.json().id}`, s)).statusCode, 404)
  assert.equal((await get('/api/company/export', s)).json().downloads.length, 0)
  const theirs = await post('/api/company/export', {}, s)
  const t2 = Object.values(unzipSync((await get(`/api/company/export/${theirs.json().id}`, s)).rawPayload)).map(x => strFromU8(x)).join('\n')
  assert.ok(t2.includes('SISTER ONLY CUSTOMER')); assert.ok(!t2.includes('HYPERLINK'))
})

test('company download: refused to every other role, to an Owner of some branches only, and without a sign-in', async () => {
  for (const email of [...OTHERS, ADMIN]) {
    const c = await login(app, email)
    const isOwner = (await one(`SELECT role_id r FROM app_user WHERE email='${email}'`)).r === 'owner'
    if (isOwner) continue
    assert.equal((await post('/api/company/export', {}, c)).statusCode, 403, email)
    assert.equal((await get('/api/company/export', c)).statusCode, 403, email)
  }
  assert.equal((await app.inject({ method: 'POST', url: '/api/company/export', payload: {} })).statusCode, 401)
  await owner.query(`UPDATE app_user SET all_branches=false WHERE email='${OWNER}'`)
  assert.equal((await post('/api/company/export', {}, await login(app, OWNER))).statusCode, 403)
  await owner.query(`UPDATE app_user SET all_branches=true WHERE email='${OWNER}'`)
})

/* ---- the whole database ---- */

test('platform admins are named on the host by company and user id, and nobody else is one', () => {
  const p = (companyId: string, userId: string) => ({ companyId, userId })
  assert.equal(isPlatformAdmin(p('marwa', 'u-admin'), {}), false)
  assert.equal(isPlatformAdmin(p('marwa', 'u-admin'), { PLATFORM_ADMINS: ' a:b , marwa:u-admin' }), true)
  assert.equal(isPlatformAdmin(p('marwa-sister-co', 'u-admin'), { PLATFORM_ADMINS: 'marwa:u-admin' }), false)
})

test('system backups: refused to everybody but the platform admin, a company Owner too', async () => {
  for (const [email, pw] of [[OWNER, PW], [SAM, SAM_PW], ...OTHERS.map(e => [e, PW])] as [string, string][]) {
    const c = await login(app, email, pw)
    assert.equal((await get('/api/platform/backups', c)).statusCode, 403, email)
    assert.equal((await post('/api/platform/backups', {}, c)).statusCode, 403, email)
    assert.equal((await post('/api/platform/backups/SB-20270101000000-abcdef/restore', { password: pw, confirm: 'RESTORE' }, c)).statusCode, 403, email)
    assert.equal((await get('/api/auth/me', c)).json().platformAdmin, undefined)
  }
  assert.equal((await get('/api/auth/me', await login(app, ADMIN))).json().platformAdmin, true)
})

test('no storage set up: nothing is taken and the screen is told', async () => {
  delete process.env.BACKUP_DIR
  assert.equal(backupDir({}), null)
  assert.equal(backupDir({ RAILWAY_VOLUME_MOUNT_PATH: '/data' }), '/data/profix-backups')
  const a = await login(app, ADMIN)
  assert.equal((await get('/api/platform/backups', a)).json().ready, false)
  assert.equal((await post('/api/platform/backups', {}, a)).statusCode, 409)
  process.env.BACKUP_DIR = dir
})

test('the daily backup is due once after 2 AM in Dubai, and an hour after a failure', () => {
  const at = (s: string) => new Date(s), b = (s: string) => [{ kind: 'automatic' as const, takenAt: s }]
  assert.equal(dailyDue(at('2027-01-01T22:05:00Z'), [], []), true)
  assert.equal(dailyDue(at('2027-01-01T22:05:00Z'), b('2026-12-31T22:01:00Z'), []), true)
  assert.equal(dailyDue(at('2027-01-01T21:55:00Z'), b('2026-12-31T22:01:00Z'), []), false)
  assert.equal(dailyDue(at('2027-01-02T09:00:00Z'), b('2027-01-01T22:01:00Z'), []), false)
  const bad: LogEntry[] = [{ at: '2027-01-01T22:01:00Z', what: 'backup', ok: false, kind: 'automatic', by: 'PROfixs' }]
  assert.equal(dailyDue(at('2027-01-01T22:30:00Z'), [], bad), false)
  assert.equal(dailyDue(at('2027-01-01T23:05:00Z'), [], bad), true)
  assert.equal(nextDaily(at('2027-01-01T21:00:00Z')), '2027-01-01T22:00:00.000Z')
})

test('back up, change the books, restore: every table is exactly as it was, for every company', async () => {
  const a = await login(app, ADMIN), o = await login(app, OWNER)
  // awkward values: Arabic, a line break, a tab, a backslash, a json null, bytes
  await owner.query(`INSERT INTO party (company_id, id, code, name, kind) VALUES ('marwa','zz-odd','ZZ3',E'شركة\\tالنور\\n\\\\N','customer')`)
  const sums = async () => {
    const out: Record<string, string> = {}
    for (const { t } of (await owner.query(`SELECT relname t FROM pg_class WHERE relkind='r' AND relnamespace='public'::regnamespace AND relname NOT IN ('session','save_once','change_log') ORDER BY 1`)).rows)
      out[t] = (await one(`SELECT count(*) || ':' || coalesce(md5(string_agg(md5(x::text), '' ORDER BY md5(x::text))), '') s FROM "${t}" x`)).s
    return out
  }
  assert.equal((await post('/api/platform/backups', {}, a)).statusCode, 202)
  await idle()
  const list = (await get('/api/platform/backups', a)).json()
  assert.equal(list.backups.length, 1, JSON.stringify(list.log)); assert.equal(list.backups[0].companies, 2)
  const id = list.backups[0].id, then = await sums()
  // later: an invoice, a deleted customer, another company's row, a changed password
  const inv = await post('/api/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 2, unitPrice: '100' }] }, o)
  assert.equal(inv.statusCode, 200, inv.body)
  await owner.query(`DELETE FROM party WHERE id='zz-odd'; UPDATE party SET name='CHANGED' WHERE id='zz-other'`)
  assert.notDeepEqual(await sums(), then)
  // refused: a wrong password, a wrong word
  const go = (body: object) => post(`/api/platform/backups/${id}/restore`, body, a)
  assert.equal((await go({ password: 'nope', confirm: 'RESTORE' })).statusCode, 401)
  assert.equal((await go({ password: PW, confirm: 'restore it' })).statusCode, 400)
  assert.equal((await post('/api/platform/backups/SB-20200101000000-abcdef/restore', { password: PW, confirm: 'RESTORE' }, a)).statusCode, 409)
  assert.equal((await post(`/api/platform/backups/${encodeURIComponent('../../etc')}/restore`, { password: PW, confirm: 'RESTORE' }, a)).statusCode, 409)
  const before = await sums()
  assert.equal((await go({ password: PW, confirm: 'RESTORE' })).statusCode, 202)
  // while it runs nobody reads or writes, and health still answers
  await new Promise(r => setTimeout(r, 300))
  const during = await get('/api/auth/me', o)
  assert.equal(during.statusCode, 503); assert.match(during.json().message, /restored from a backup/)
  await assert.rejects(withCompany(db, 'marwa', tx => tx.query('SELECT 1')), /restored from a backup/)
  assert.equal((await app.inject({ method: 'GET', url: '/api/health' })).statusCode, 200)
  await idle()
  const now = await sums(), log = await readLog()
  assert.equal(log[0]!.what === 'restore' && log[0]!.ok, true, JSON.stringify(log[0]))
  const { audit_log: _n, ...rest } = now, { audit_log: _t, ...was } = then // the restore itself is written in the audit trail
  assert.deepEqual(rest, was)
  assert.equal(Number((await one(`SELECT count(*) n FROM audit_log WHERE action='system_restore'`)).n), 1)
  assert.equal((await owner.query(`SELECT 1 FROM pg_namespace WHERE nspname='before_restore'`)).rowCount, 0)
  // everybody signs in again, row security holds, and work goes on (numbers included)
  assert.equal((await get('/api/auth/me', a)).statusCode, 401)
  const o2 = await login(app, OWNER)
  const inv2 = await post('/api/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 2, unitPrice: '100' }] }, o2)
  assert.equal(inv2.statusCode, 200, inv2.body); assert.equal(inv2.json().docNo, inv.json().docNo)
  assert.equal((await withCompany(db, 'marwa', tx => tx.query(`SELECT 1 FROM party WHERE id='zz-other'`))).rowCount, 0)
  await assert.rejects(withCompany(db, 'marwa', tx => tx.query('DELETE FROM journal')), /permission denied/)
  assert.ok((await one(`SELECT count(*) n FROM pg_trigger WHERE tgname='note_change'`)).n > 200)
  // the backup kept just before holds the later work, so the restore can itself be undone
  const kept = (await listBackups()).find(b => b.kind === 'before_restore')!
  await restoreBackup(kept.id, 'test', 0)
  const { audit_log: _a, ...back } = await sums(), { audit_log: _b, ...later } = before
  assert.deepEqual(back, later)
})

test('a backup from before the latest migrations is restored and brought up to date', async () => {
  // as if migration 342 (the customer's department) had come after the backup: the tables are built without it, then it runs on the old rows
  const LATE = '342_customer_department.sql'
  const m = await takeBackup('manual', 'test'), file = path.join(dir, m.id, 'manifest.json')
  const cols = async () => (await owner.query(`SELECT table_name t, column_name c FROM information_schema.columns WHERE table_schema='public' ORDER BY 1,2`)).rows
  const was = await cols()
  const old = { ...m, migrations: m.migrations.filter(x => x !== LATE), tables: m.tables }
  assert.equal(old.migrations.length, m.migrations.length - 1)
  const party = old.tables.find(t => t.name === 'party')!
  {
    // the row file is written again without the new column, as the older version would have
    const { createGzip } = await import('node:zlib'), { createHash } = await import('node:crypto'), { buffer } = await import('node:stream/consumers'), { to } = await import('pg-copy-streams')
    const c = await owner.connect(), keep = party.columns.filter(x => x !== 'department')
    const z = await buffer(c.query(to(`COPY party (${keep.map(x => `"${x}"`).join(',')}) TO STDOUT`)).pipe(createGzip())); c.release()
    await writeFile(path.join(dir, m.id, 'party.copy.gz'), z)
    Object.assign(party, { columns: keep, sha256: createHash('sha256').update(z).digest('hex'), bytes: z.length })
  }
  const sm = old.tables.find(t => t.name === 'schema_migration')!
  const { gzipSync } = await import('node:zlib'), { createHash } = await import('node:crypto')
  const z = gzipSync(old.migrations.map(n => `${n}\t2026-12-01 00:00:00+00\n`).join(''))
  await writeFile(path.join(dir, m.id, 'schema_migration.copy.gz'), z)
  Object.assign(sm, { columns: ['name', 'applied_at'], rows: old.migrations.length, sha256: createHash('sha256').update(z).digest('hex') })
  await writeFile(file, JSON.stringify(old))
  await restoreBackup(m.id, 'test', 0)
  assert.deepEqual(await cols(), was)
  assert.equal(Number((await one('SELECT count(*) n FROM schema_migration')).n), m.migrations.length)
  await login(app, OWNER)
})

test('a damaged backup or one of another version is refused before anything changes, and a failed restore leaves the books', async () => {
  const a = await login(app, ADMIN)
  const go = async (id: string) => { const r = await post(`/api/platform/backups/${id}/restore`, { password: PW, confirm: 'RESTORE' }, a); return [r.statusCode, r.json().message] as const }
  const m = await takeBackup('manual', 'test')
  await writeFile(path.join(dir, m.id, 'manifest.json'), JSON.stringify({ ...m, migrations: [...m.migrations, '999_later.sql'] }))
  assert.match((await go(m.id))[1], /another version/)
  await writeFile(path.join(dir, m.id, 'manifest.json'), JSON.stringify(m))
  await writeFile(path.join(dir, m.id, 'party.copy.gz'), 'broken')
  assert.match((await go(m.id))[1], /damaged/)
  const n = (await one('SELECT count(*) n FROM party')).n
  await assert.rejects(restoreBackup(m.id, 'test', 0))
  assert.equal(maintenance.on, false); assert.equal(running.what, null)
  assert.equal((await one('SELECT count(*) n FROM party')).n, n)
  assert.equal((await get('/api/auth/me', a)).statusCode, 200, 'still signed in')
  assert.equal((await readLog())[0]!.ok, false)
})

test('one at a time, and older backups of a kind are removed', async () => {
  const [x, y] = await Promise.allSettled([takeBackup('manual', 't'), takeBackup('manual', 't')])
  assert.deepEqual([x.status, y.status].sort(), ['fulfilled', 'rejected'])
  for (let i = 0; i < KEEP.before_restore + 1; i++) await takeBackup('before_restore', 't')
  assert.equal((await listBackups()).filter(b => b.kind === 'before_restore').length, KEEP.before_restore)
  assert.ok((await readdir(dir)).every(f => !f.endsWith('.part')))
})
