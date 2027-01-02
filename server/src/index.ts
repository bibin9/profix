import { createPool, migrate } from './db.js'
import { existsSync } from 'node:fs'
import { buildApp } from './app.js'
import { syncAdmin } from './admin-sync.js'
import { withTx, withCompany } from './db.js'
import { sweep } from './process/engine.js'
import { leaversSweep } from './people.js'
import { tick } from './process/actions.js'
import { sendAllMessages } from './messages.js'
import { crmSweep } from './crmReminders.js'
import { ticketSweep } from './tickets.js'
import { sendAllDue } from './process/outbox.js'
import { sendAllLinks } from './process/links.js'
import { publishDue } from './process/versions.js'
import { sweepEInvoices } from './einvWork.js'
import { dailyTick } from './systemBackup.js'
import { runCalculation } from './commission/service.js'

// The screens: WEB_DIR when set, otherwise the server build next to this folder when it was built (so a host
// that runs the build but was not given WEB_DIR still serves the app instead of an empty page).
if (!process.env.WEB_DIR && existsSync(new URL('../../dist-server/index.html', import.meta.url))) {
  process.env.WEB_DIR = new URL('../../dist-server', import.meta.url).pathname
}

// On a host that gives one database URL (Railway), the application role's URL is the owner's with the
// profix_app user and APP_DB_PASSWORD swapped in, so only the owner URL and that password need setting.
if (!process.env.DATABASE_URL && process.env.DATABASE_OWNER_URL && process.env.APP_DB_PASSWORD) {
  const u = new URL(process.env.DATABASE_OWNER_URL)
  u.username = 'profix_app'
  u.password = encodeURIComponent(process.env.APP_DB_PASSWORD)
  process.env.DATABASE_URL = u.toString()
}

if (process.env.DATABASE_OWNER_URL) {
  const owner = createPool(process.env.DATABASE_OWNER_URL)
  await migrate(owner)
  // also at start-up, in case the host skipped the release step: the sample company's admin sign-in is kept working
  await syncAdmin(owner).catch(e => console.error('admin-sync failed:', e))
  await owner.end()
}
// Every database call costs a network round trip. On Railway the database should be reached over the private network
// (host *.railway.internal, in the same region as this service); a public proxy host (*.proxy.rlwy.net) adds about
// 100-150 ms to each call (UAT 8 Dec). Say so in the deploy log, without printing the URL itself.
try {
  const host = new URL(process.env.DATABASE_URL ?? '').hostname
  const where = host.endsWith('.railway.internal') ? 'Railway private network' : /rlwy\.net$|railway\.app$/.test(host) ? 'PUBLIC Railway proxy: set DATABASE_OWNER_URL to the private ${{Postgres.DATABASE_URL}}' : 'other host'
  console.log(`database connection: ${where}${process.env.RAILWAY_REPLICA_REGION ? `; this service runs in ${process.env.RAILWAY_REPLICA_REGION}` : ''}`)
} catch { /* no URL: createPool says so */ }
const db = createPool()
const app = await buildApp(db, { logger: true })
await app.listen({ port: Number(process.env.PORT ?? 4000), host: '0.0.0.0' })

// Process Setup: approvals not decided within the hours their level allows are escalated. Checked every five minutes
// (and whenever approvals are listed), so a restart loses nothing: the times are in the database.
setInterval(async () => {
  try {
    const ids = await withTx(db, async tx => (await tx.query<{ id: string }>('SELECT approval_companies_pending() AS id')).rows.map(r => r.id))
    for (const id of ids) await withCompany(db, id, tx => sweep(tx, id))
  } catch (e) { console.error('approval escalation check failed:', (e as Error).message) }
}, 5 * 60_000).unref()

// Workflow Studio (23 Dec): drafts set to be published at a date and time. Checked every half minute; the times are in the
// database, so a restart loses nothing.
let publishing = false
setInterval(async () => {
  if (publishing) return
  publishing = true
  try {
    const ids = await withTx(db, async tx => (await tx.query<{ id: string }>('SELECT process_companies_due() AS id')).rows.map(r => r.id))
    for (const id of ids) await withCompany(db, id, tx => publishDue(tx, id)).catch(e => console.error(`publishing at a set time failed for ${id}:`, (e as Error).message))
  } catch (e) { console.error('publishing at a set time failed:', (e as Error).message) } finally { publishing = false }
}, 30_000).unref()

// Workflow Studio (23 Dec): the tasks and drafts PROfixs makes by itself. Looked at every fifteen seconds; a company where nothing
// was saved since the last look is left alone. What was done is in the database, so a restart loses nothing and repeats nothing.
let acting = false
setInterval(async () => {
  if (acting) return
  acting = true
  try { await tick(db, await withTx(db, async tx => (await tx.query<{ id: string }>('SELECT workflow_companies_due() AS id')).rows.map(r => r.id))) } catch (e) { console.error('workflow actions failed:', (e as Error).message) } finally { acting = false }
}, 15_000).unref()

// Workflow Studio (23 Dec): messages to outside systems, from the list in the database, one run at a time.
let telling = false
setInterval(async () => {
  if (telling) return
  telling = true
  try { await sendAllLinks(db) } catch (e) { console.error('messages to outside systems failed:', (e as Error).message) } finally { telling = false }
}, 10_000).unref()

// The emails of approvals and process steps (22 Dec): sent every half minute from the queue in the database, one run at a time.
let sending = false
setInterval(async () => {
  if (sending) return
  sending = true
  try { await sendAllDue(db) } catch (e) { console.error('approval emails failed:', (e as Error).message) } finally { sending = false }
}, 30_000).unref()

// CRM (24 Dec): reminders of activities, and overdue ones reported to the team's manager. Looked at every minute; what was
// told is marked in the database, so a restart repeats nothing.
let reminding = false
setInterval(async () => {
  if (reminding) return
  reminding = true
  try {
    const ids = await withTx(db, async tx => (await tx.query<{ id: string }>('SELECT crm_companies_due() AS id')).rows.map(r => r.id))
    for (const id of ids) await withCompany(db, id, tx => crmSweep(tx, id)).catch(e => console.error(`CRM reminders failed for ${id}:`, (e as Error).message))
    // CRM stage 3c: customer complaints past their time
    const late = await withTx(db, async tx => (await tx.query<{ id: string }>('SELECT crm_tickets_due() AS id')).rows.map(r => r.id))
    for (const id of late) await withCompany(db, id, tx => ticketSweep(tx, id)).catch(e => console.error(`Complaint times failed for ${id}:`, (e as Error).message))
  } catch (e) { console.error('CRM reminders failed:', (e as Error).message) } finally { reminding = false }
}, 60_000).unref()

// Employees (29 Dec): the day after a planned last working day, the sign-in and the sales setup go off. The dates are in the
// database, so a restart loses nothing.
setInterval(async () => {
  try {
    const ids = await withTx(db, async tx => (await tx.query<{ id: string }>('SELECT leavers_companies_due() AS id')).rows.map(r => r.id))
    for (const id of ids) await withCompany(db, id, tx => leaversSweep(tx, id)).catch(e => console.error(`closing the access of leavers failed for ${id}:`, (e as Error).message))
  } catch (e) { console.error('closing the access of leavers failed:', (e as Error).message) }
}, 60_000).unref()

// CRM stage 3: campaign emails and WhatsApp messages leave from the queue in the database, a few a minute, one run at a time.
let writing = false
setInterval(async () => {
  if (writing) return
  writing = true
  try { await sendAllMessages(db) } catch (e) { console.error('CRM messages failed:', (e as Error).message) } finally { writing = false }
}, 10_000).unref()

// E-invoicing (25 Dec): sends the provider did not answer, documents waiting for its answer, and suppliers' e-invoices. Looked at
// every half minute, one run at a time; what is due is in the database, so a restart loses nothing.
let invoicing = false
setInterval(async () => {
  if (invoicing) return
  invoicing = true
  try { await sweepEInvoices(db) } catch (e) { console.error('e-invoicing failed:', (e as Error).message) } finally { invoicing = false }
}, 30_000).unref()

// System backups (1 Jan 2027): one a day after 2 AM in Dubai, where storage for them is set up. Looked at every five minutes and at
// start-up; the backups themselves say when the last one was taken, so a restart loses nothing and repeats nothing.
const daily = () => { dailyTick().catch(e => console.error('the daily backup failed:', (e as Error).message)) }
setTimeout(daily, 20_000).unref()
setInterval(daily, 5 * 60_000).unref()

// The notes of which tables changed (changes.ts) are needed for a day at most: older ones are dropped every hour.
setInterval(() => { withTx(db, tx => tx.query('SELECT change_log_trim()')).catch(e => console.error('trimming the change notes failed:', (e as Error).message)) }, 60 * 60_000).unref()

// Sales Commission Management (28 Dec): commission is worked out again once an hour in each company with a policy in use, so what
// a payment, a return or a new sale changed is there without anyone pressing Calculate. Approved amounts never change by it.
let earning = false
setInterval(async () => {
  if (earning) return
  earning = true
  try {
    const ids = await withTx(db, async tx => (await tx.query<{ id: string }>('SELECT commission_companies_due() AS id')).rows.map(r => r.id))
    for (const id of ids) await withCompany(db, id, tx => runCalculation(tx, { companyId: id, userId: null }, { how: 'automatic' })).catch(e => console.error(`calculating commission failed for ${id}:`, (e as Error).message))
  } catch (e) { console.error('calculating commission failed:', (e as Error).message) } finally { earning = false }
}, 5 * 60_000).unref()
