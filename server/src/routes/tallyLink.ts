import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { badRequest, can, conflict, forbidden, HttpError, notFound, type Perms, type Principal } from '../access.js'
import { newToken, sha256 } from '../password.js'
import { today } from '../stock.js'
import { readTally, readTallySales, type TallyFile } from '../tally.js'
import { addDay, ASK_COMPANIES, askMasters, askSales, connectorFile, months, readCompanies, tallyRefusal, tallyText, type OpenCompany } from '../tallyLink.js'
import { asOn, askOpening, composeOpening, OPENING_PARTS, otherDay, yearStart, type Ask, type OpeningPart } from '../tallyOpening.js'
import { execute, ImportIn, keepSales, plan, planSales } from './imports.js'
import { me } from '../app.js'

/*
 * The live link from Tally (2 Jan 2027, the owner chose "Tally into PROfixs"): a connector on the PC where Tally is open reads it
 * and sends here what is new. Settings › Data Import › Live from Tally:
 *   1 install the connector, 2 choose the Tally company, 3 check what the first read would add, 4 live.
 * Customers, suppliers, ledgers, units and items that are new in Tally are added with the same plan as the masters-only file
 * import; what is here already is never changed. Sales invoices come in as read-only history (sales_history), nothing is posted.
 * With "Masters and balances" the first read also holds the open bills, balances and stock of the day before the start date
 * (tallyOpening.ts). They are posted once, at Start, with the plan and the checks of the file import. Later reads bring masters only.
 * The connector asks what to do every few seconds to a minute (/agent/hello), passes the questions it is given to Tally and sends the
 * answers back (/agent/result).
 */
const MB = 1024 * 1024
/** Sales invoices changed later than this many days back are not read again by themselves. */
const LOOK_BACK = 60

interface Link {
  id: string; code_hash: string | null; code_live: boolean; token_hash: string | null; pc: string; seen_s: number | null; last_seen_at: Date | null; tally_open: boolean; companies: OpenCompany[]
  tally_company: string; bring_sales: boolean; sales_from: string | null; bring: 'all' | 'masters'; start_date: string | null; opening_asks: Ask[]; every_minutes: number; preview: Preview | null; started_at: Date | null; started_by: string | null; paused: boolean
  asked_at: Date | null; held: boolean; masters_at: Date | null; masters_mark: string | null; masters_sha: string | null; sales_at: Date | null; sales_mark: string | null; sales_done_to: string | null; created_by: string
}
interface Counts { customers: number; suppliers: number; accounts: number; items: number; units: number }
interface Preview { counts: Counts; here: Counts; names: Record<'customers' | 'suppliers' | 'accounts' | 'items', string[]>; notes: string[] }
interface Job { id: string; xml: string }
type LogKind = 'masters' | 'sales' | 'opening'

const SQL = `SELECT *, code_expires_at > now() AS code_live, extract(epoch FROM now() - last_seen_at)::int AS seen_s, coalesce(hold_until > now(), false) AS held,
  to_char(sales_from,'YYYY-MM-DD') AS sales_from, to_char(start_date,'YYYY-MM-DD') AS start_date, to_char(sales_done_to,'YYYY-MM-DD') AS sales_done_to FROM tally_link WHERE company_id=$1`
const linkOf = async (tx: Tx, companyId: string, lock = false) => (await tx.query<Link>(SQL + (lock ? ' FOR UPDATE' : ''), [companyId])).rows[0] ?? null

function admin(req: FastifyRequest): Principal {
  const p = me(req)
  if (!can(p, 'settings', 'create')) throw forbidden('Only an administrator can connect Tally.')
  return p
}
const lc = (s: string) => s.trim().toLowerCase()
const online = (l: Link) => !!l.token_hash && l.seen_s !== null && l.seen_s < 180
const openNow = (l: Link) => l.companies.find(c => c.name === l.tally_company)

/** The day the balances of this Tally company came in, by file or by this link; null while they have not. */
const balancesIn = async (tx: Tx, companyId: string, tallyCompany: string) => (await tx.query<{ at: string }>(
  `SELECT to_char(created_at AT TIME ZONE 'Asia/Dubai','YYYY-MM-DD') AS at FROM data_import WHERE company_id=$1 AND source='tally' AND COALESCE(summary->>'bring','all')='all'
     AND lower(trim(COALESCE(summary->>'tallyCompany','')))=$2 ORDER BY created_at DESC LIMIT 1`, [companyId, lc(tallyCompany)])).rows[0]?.at ?? null
const openingFile = async (tx: Tx, companyId: string) => {
  const r = (await tx.query<{ body: string }>(`SELECT body FROM tally_link_opening WHERE company_id=$1 AND part='file'`, [companyId])).rows[0]
  return r ? JSON.parse(r.body) as { file: TallyFile; notes: string[] } : null
}

/** What the screen shows. */
async function view(tx: Tx, companyId: string) {
  const l = await linkOf(tx, companyId)
  if (!l) return { step: 'install' as const, connected: false }
  const step = !l.token_hash ? 'install' : !l.tally_company ? 'choose' : !l.started_at ? 'check' : 'live'
  const log = (await tx.query(`SELECT id::text AS id, at, kind, ok, summary FROM tally_link_log WHERE company_id=$1 ORDER BY id DESC LIMIT 20`, [companyId])).rows
  return { step, connected: !!l.token_hash, waiting: !!l.code_hash && l.code_live, pc: l.pc, online: online(l), lastSeen: l.last_seen_at, tallyOpen: l.tally_open && online(l), companies: l.companies.map(c => c.name),
    tallyCompany: l.tally_company, companyOpen: !!openNow(l) && l.tally_open && online(l), bringSales: l.bring_sales, salesFrom: l.sales_from, bring: l.bring, startDate: l.start_date, balancesIn: l.tally_company ? await balancesIn(tx, companyId, l.tally_company) : null,
    openingReady: l.bring === 'all' && !l.started_at && !l.opening_asks.length && !!(await tx.query(`SELECT 1 FROM tally_link_opening WHERE company_id=$1 AND part='file'`, [companyId])).rowCount, openingLeft: l.opening_asks.length, everyMinutes: l.every_minutes, preview: l.preview, paused: l.paused,
    asked: !!l.asked_at && (!l.masters_at || l.asked_at > l.masters_at || (l.bring_sales && (!l.sales_at || l.asked_at > l.sales_at))), startedAt: l.started_at, mastersAt: l.masters_at, salesAt: l.sales_at, salesDoneTo: l.sales_done_to, log }
}

/** What the connector should read now. Masters come first, because the sales are matched to them. */
function jobsFor(l: Link): Job[] {
  const now = openNow(l)
  if (!now || l.paused || l.held) return []
  const due = (at: Date | null, mark: string | null, is: string) => !at || (!!l.asked_at && l.asked_at > at) || (Date.now() - at.getTime() >= l.every_minutes * 60_000 && (!is || is !== mark))
  if (!l.started_at) {
    if (!l.preview || (l.asked_at && (!l.masters_at || l.asked_at > l.masters_at))) return [{ id: 'masters', xml: askMasters(l.tally_company) }]
    if (l.bring !== 'all' || !l.start_date) return []
    const on = asOn(l.start_date), from = yearStart(now, on)
    return l.opening_asks.slice(0, 10).map(a => ({ id: `open:${a.part}:${on}`, xml: askOpening(l.tally_company, a, from, on) }))
  }
  if (due(l.masters_at, l.masters_mark, now.masters)) return [{ id: 'masters', xml: askMasters(l.tally_company) }]
  if (!l.bring_sales || !l.sales_from) return []
  const t = today()
  let from = ''
  if (!l.sales_at) from = l.sales_done_to ? addDay(l.sales_done_to, 1) : l.sales_from
  else if (due(l.sales_at, l.sales_mark, now.vouchers)) { const back = addDay(t, -LOOK_BACK); from = back > l.sales_from ? back : l.sales_from }
  if (!from) return []
  const all = months(from > t ? t : from, t)
  return all.slice(0, 3).map(m => ({ id: `sales:${m.from}:${m.to}`, xml: askSales(l.tally_company, m.from, m.to) }))
}

async function note(tx: Tx, companyId: string, kind: LogKind, ok: boolean, summary: object) {
  // the same fault again and again is one line
  if (!ok) {
    const last = (await tx.query<{ ok: boolean; same: boolean }>('SELECT ok, summary = $2::jsonb AS same FROM tally_link_log WHERE company_id=$1 ORDER BY id DESC LIMIT 1', [companyId, JSON.stringify(summary)])).rows[0]
    if (last && !last.ok && last.same) return
  }
  await tx.query('INSERT INTO tally_link_log (company_id, kind, ok, summary) VALUES ($1,$2,$3,$4)', [companyId, kind, ok, JSON.stringify(summary)])
}
async function failed(tx: Tx, l: Link, companyId: string, kind: LogKind, message: string) {
  await note(tx, companyId, kind, false, { message: message.slice(0, 500) })
  await tx.query('UPDATE tally_link SET hold_until = now() + make_interval(mins => $2) WHERE company_id=$1', [companyId, Math.min(l.every_minutes, 15)])
}

/** The records come in under the name of the administrator who connected or started the link, while they may still import. */
async function actingAs(tx: Tx, companyId: string, l: Link): Promise<Principal | null> {
  const id = l.started_by ?? l.created_by
  const u = (await tx.query<{ name: string; email: string | null; role_id: string; perms: Perms; active: boolean }>(
    'SELECT u.name, u.email, u.role_id, u.active, r.perms FROM app_user u JOIN role r ON r.company_id=u.company_id AND r.id=u.role_id WHERE u.company_id=$1 AND u.id=$2', [companyId, id])).rows[0]
  if (!u?.active) return null
  const p: Principal = { companyId, userId: id, name: u.name, email: u.email ?? '', roleId: u.role_id, perms: u.perms, branches: 'all' }
  return can(p, 'settings', 'create') ? p : null
}

const keepPart = (tx: Tx, companyId: string, part: string, body: string) => tx.query('INSERT INTO tally_link_opening (company_id, part, body) VALUES ($1,$2,$3) ON CONFLICT (company_id, part) DO UPDATE SET body=EXCLUDED.body', [companyId, part, body.replace(/\0/g, '')])
/** The balances are read from the beginning; the masters read before are kept. */
async function askAgain(tx: Tx, companyId: string) {
  await tx.query(`DELETE FROM tally_link_opening WHERE company_id=$1 AND part<>'masters'`, [companyId])
  await tx.query('UPDATE tally_link SET opening_asks=$2 WHERE company_id=$1', [companyId, JSON.stringify(OPENING_PARTS.map(part => ({ part })))])
}
/** One of the answers the opening balances are made of; with the last of them they are put together. */
async function takeOpening(tx: Tx, p: Principal, l: Link, xml: string, part: string, on: string) {
  const ask = l.opening_asks.find(a => a.part === part)
  if (!ask || !l.start_date || asOn(l.start_date) !== on) return
  const other = otherDay(xml, on)
  if (other) throw badRequest(`Tally gave its balances of ${other} instead of ${on}. In Educational mode Tally only knows the 1st, 2nd and 31st of a month: choose a start date one day after one of those.`)
  if (part === 'ledgers' && !/<LEDGER[\s>]/i.test(xml)) throw badRequest('Tally sent no ledger balances.')
  await keepPart(tx, p.companyId, part, xml)
  let asks = l.opening_asks.filter(a => a !== ask)
  if (!asks.length) {
    const have = new Map((await tx.query<{ part: string; body: string }>('SELECT part, body FROM tally_link_opening WHERE company_id=$1', [p.companyId])).rows.map(r => [r.part, r.body]))
    const names = have.get('asked') ? JSON.parse(have.get('asked')!) as Ask[] : []
    const made = composeOpening(have.get('masters')!, Object.fromEntries(OPENING_PARTS.map(x => [x, have.get(x) ?? ''])) as Record<OpeningPart, string>, new Map(names.map(a => [a.item!, have.get(a.part) ?? ''])), on)
    if (made.asks.length) { asks = made.asks.map((item, i) => ({ part: `item${i}`, item })); await keepPart(tx, p.companyId, 'asked', JSON.stringify(asks)) } else {
      made.file.company = l.tally_company
      // renamed in Tally since it came in here: it is the same record, so its balance goes to the name it has here
      const known = new Map((await tx.query<{ guid: string; name: string }>('SELECT guid, name FROM tally_link_record WHERE company_id=$1 AND tally_company=$2', [p.companyId, l.tally_company])).rows.map(r => [r.guid, r.name]))
      for (const x of [...made.file.ledgers, ...made.file.items]) if (x.guid && known.has(x.guid)) x.name = known.get(x.guid)!
      await tx.query(`DELETE FROM tally_link_opening WHERE company_id=$1 AND part<>'masters'`, [p.companyId])
      await keepPart(tx, p.companyId, 'file', JSON.stringify({ file: made.file, notes: made.notes }))
    }
  }
  await tx.query('UPDATE tally_link SET opening_asks=$2 WHERE company_id=$1', [p.companyId, JSON.stringify(asks)])
}

/** Masters from Tally: in step 3 only counted, once live added. */
async function takeMasters(tx: Tx, p: Principal, l: Link, xml: string) {
  const sha = createHash('sha256').update(xml).digest('hex'), mark = openNow(l)?.masters ?? ''
  const done = () => tx.query('UPDATE tally_link SET masters_at=now(), masters_mark=$2, masters_sha=$3 WHERE company_id=$1', [p.companyId, mark, sha])
  if (l.started_at && sha === l.masters_sha) { await done(); return }
  const t: TallyFile = readTally(xml)
  if (!t.ledgers.length && !t.items.length) throw badRequest('Tally sent no ledgers and no items.')
  t.company = l.tally_company
  // Known by Tally's own id: brought in before, or already matched. One renamed on either side, or deleted here, is not added again.
  const known = new Map((await tx.query<{ guid: string; name: string }>('SELECT guid, name FROM tally_link_record WHERE company_id=$1 AND tally_company=$2', [p.companyId, l.tally_company])).rows.map(r => [r.guid, r.name]))
  const all = [...t.ledgers, ...t.items]
  const renamed = all.filter(x => x.guid && known.has(x.guid) && known.get(x.guid) !== x.name)
  const notes = renamed.map(x => `${known.get(x.guid)} is now called ${x.name} in Tally. Change the name here too, so its sales keep matching.`)
  const fresh: TallyFile = { ...t, ledgers: t.ledgers.filter(x => !x.guid || !known.has(x.guid)), items: t.items.filter(x => !x.guid || !known.has(x.guid)) }
  const pl = await plan(tx, p, fresh, ImportIn.parse({ xml, bring: 'masters' }))
  if (pl.errors.length) throw badRequest(pl.errors.join(' '))
  const units = pl.units.filter(u => u.create)
  const add = { customers: pl.customers.filter(c => !c.existing), suppliers: pl.suppliers.filter(c => !c.existing), accounts: pl.newAccounts, items: pl.items.filter(i => !i.existing) }
  const counts: Counts = { customers: add.customers.length, suppliers: add.suppliers.length, accounts: add.accounts.length, items: add.items.length, units: units.length }
  const names = Object.fromEntries(Object.entries(add).map(([k, v]) => [k, v.slice(0, 200).map(x => x.name)])) as Preview['names']
  notes.push(...pl.warnings)
  if (!l.started_at) {
    const here: Counts = { customers: pl.customers.length - counts.customers, suppliers: pl.suppliers.length - counts.suppliers, accounts: 0, items: pl.items.length - counts.items, units: pl.units.length - units.length }
    await tx.query('UPDATE tally_link SET preview=$2 WHERE company_id=$1', [p.companyId, JSON.stringify({ counts, here, names, notes: notes.slice(0, 100) } satisfies Preview)])
    await done()
    await keepPart(tx, p.companyId, 'masters', xml)
    if (l.bring === 'all') await askAgain(tx, p.companyId)
    return
  }
  const some = Object.values(counts).some(n => n > 0)
  if (some) await execute(tx, p, pl, sha256(`live|${randomUUID()}`), undefined)
  await remember(tx, p.companyId, l.tally_company, renamed, [...fresh.ledgers, ...fresh.items])
  if (some || renamed.length) await note(tx, p.companyId, 'masters', true, { counts, names: Object.fromEntries(Object.entries(names).map(([k, v]) => [k, v.slice(0, 20)])), notes: notes.slice(0, 50) })
  await done()
}

/** Keep Tally's id of everything that is here now, so that it is known by it from now on. */
async function remember(tx: Tx, companyId: string, tallyCompany: string, renamed: { guid: string; name: string }[], all: { guid: string; name: string }[]) {
  const here = new Set((await tx.query<{ n: string }>(`SELECT lower(trim(name)) AS n FROM party WHERE company_id=$1 UNION SELECT lower(trim(name)) FROM item WHERE company_id=$1 UNION SELECT lower(trim(name)) FROM account WHERE company_id=$1`, [companyId])).rows.map(r => r.n))
  const keep = [...new Map([...renamed, ...all.filter(x => x.guid && here.has(lc(x.name)))].map(x => [x.guid, x.name]))]
  if (keep.length) await tx.query(`INSERT INTO tally_link_record (company_id, tally_company, guid, name) SELECT $1, $2, g, n FROM unnest($3::text[], $4::text[]) AS u(g, n)
    ON CONFLICT (company_id, tally_company, guid) DO UPDATE SET name=EXCLUDED.name`, [companyId, tallyCompany, keep.map(x => x[0]), keep.map(x => x[1])])
}

/** The sales invoices of a period take the place of what the link brought in for it before, so a change or a deletion in Tally shows too. */
async function takeSales(tx: Tx, p: Principal, l: Link, xml: string, from: string, to: string) {
  const t = /<VOUCHER[\s>]/i.test(xml) ? readTallySales(xml) : { company: '', sales: [], skipped: { cancelled: 0, otherTypes: 0, noLines: 0 } }
  t.sales = t.sales.filter(s => s.date >= from && s.date <= to)
  const pl = await planSales(tx, p, t)
  const mine = `tally-link:${sha256(l.tally_company).slice(0, 24)}`
  // what a Day Book file already brought in is not there twice
  const other = new Set((await tx.query<{ k: string }>(`SELECT DISTINCT to_char(doc_date,'YYYY-MM-DD') || '|' || voucher_no || '|' || party_id AS k FROM sales_history WHERE company_id=$1 AND import_id<>$2 AND doc_date BETWEEN $3 AND $4`, [p.companyId, mine, from, to])).rows.map(r => r.k))
  const rows = pl.rows.filter(r => !other.has(`${r.date}|${r.voucherNo}|${r.partyId}`))
  const gone = (await tx.query('DELETE FROM sales_history WHERE company_id=$1 AND import_id=$2 AND doc_date BETWEEN $3 AND $4', [p.companyId, mine, from, to])).rowCount ?? 0
  await keepSales(tx, p.companyId, mine, rows, 'tally-live')
  if (rows.length !== gone || (!l.sales_at && rows.length)) await note(tx, p.companyId, 'sales', true, { from, to, invoices: new Set(rows.map(r => `${r.date}|${r.voucherNo}`)).size, lines: rows.length, before: gone, notes: pl.warnings })
  const last = to >= today()
  await tx.query(`UPDATE tally_link SET sales_done_to=$2, sales_at=CASE WHEN $3 THEN now() ELSE sales_at END, sales_mark=CASE WHEN $3 THEN $4 ELSE sales_mark END WHERE company_id=$1`, [p.companyId, to, last, openNow(l)?.vouchers ?? ''])
}

export async function tallyLinkRoutes(app: FastifyInstance) {
  const db = app.db
  app.get('/tally-link', async req => { const p = admin(req); return withCompany(db, p.companyId, tx => view(tx, p.companyId)) })

  /** The connector to download, with a fresh one-time code in it. The PC connected now, if any, goes on until the new one has run. */
  app.post('/tally-link/connector', async req => {
    const p = admin(req)
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : `${req.protocol}://${String(req.headers.host ?? '')}`
    if (!/^https?:\/\/[A-Za-z0-9.:[\]-]+$/.test(origin)) throw badRequest('Open PROfixs at its usual address and try again.')
    const code = randomBytes(24).toString('base64url')
    return withCompany(db, p.companyId, async tx => {
      const id = (await tx.query<{ id: string }>(`INSERT INTO tally_link (company_id, id, code_hash, code_expires_at, created_by, sales_from) VALUES ($1,$2,$3, now() + interval '24 hours', $4, date_trunc('year', now() - interval '1 year')::date)
        ON CONFLICT (company_id) DO UPDATE SET code_hash=EXCLUDED.code_hash, code_expires_at=EXCLUDED.code_expires_at RETURNING id`, [p.companyId, randomUUID().slice(0, 8), sha256(code), p.userId])).rows[0]!.id
      await audit(tx, p, 'create', 'tally_link', id, null, { connector: 'downloaded' }, req.ip)
      return { fileName: 'PROfixs Tally Connector.cmd', text: await connectorFile(origin, id, code) }
    })
  })

  const Settings = z.object({ tallyCompany: z.string().trim().min(1).max(200).optional(), bringSales: z.boolean().optional(), salesFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    everyMinutes: z.number().int().min(5).max(1440).optional(), bring: z.enum(['all', 'masters']).optional(), startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), paused: z.boolean().optional() })
  app.put('/tally-link', async req => {
    const p = admin(req), b = Settings.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const l = await linkOf(tx, p.companyId, true)
      if (!l?.token_hash) throw notFound('Tally connection')
      if (b.salesFrom && b.salesFrom > today()) throw badRequest('Sales from cannot be in the future.')
      const other = b.tallyCompany !== undefined && b.tallyCompany !== l.tally_company
      if (other && !l.companies.some(c => c.name === b.tallyCompany)) throw badRequest('This company is not open in Tally on that PC. Open it there first.')
      if (b.startDate && b.startDate > today()) throw badRequest('The start date cannot be in the future.')
      const inAt = await balancesIn(tx, p.companyId, b.tallyCompany ?? l.tally_company)
      if (b.bring === 'all' && inAt) throw conflict('The balances of this Tally company are already in PROfixs.')
      // balances are offered first, while they are not here yet
      const bring = b.bring ?? (other ? (inAt ? 'masters' : 'all') : l.bring), startDate = b.startDate ?? (other || !l.start_date ? today() : l.start_date)
      // the balances asked for while live: back to the check, which reads everything again
      const back = !other && !!l.started_at && b.bring === 'all'
      const s = { company: b.tallyCompany ?? l.tally_company, sales: b.bringSales ?? l.bring_sales, from: b.salesFrom ?? l.sales_from, every: b.everyMinutes ?? l.every_minutes, paused: b.paused ?? l.paused }
      // another company is checked before anything of it comes in; an earlier first day, or sales switched on, reads the sales from their start
      const again = other || s.from !== l.sales_from || (s.sales && !l.bring_sales)
      await tx.query(`UPDATE tally_link SET tally_company=$2, bring_sales=$3, sales_from=$4, every_minutes=$5, paused=$6, hold_until=NULL,
          preview=CASE WHEN $7 THEN NULL ELSE preview END, started_at=CASE WHEN $7 THEN NULL ELSE started_at END, started_by=CASE WHEN $7 THEN NULL ELSE started_by END,
          masters_at=CASE WHEN $7 THEN NULL ELSE masters_at END, masters_mark=CASE WHEN $7 THEN NULL ELSE masters_mark END, masters_sha=CASE WHEN $7 THEN NULL ELSE masters_sha END,
          sales_at=CASE WHEN $8 THEN NULL ELSE sales_at END, sales_mark=CASE WHEN $8 THEN NULL ELSE sales_mark END, sales_done_to=CASE WHEN $8 THEN NULL ELSE sales_done_to END WHERE company_id=$1`,
        [p.companyId, s.company, s.sales, s.from, s.every, s.paused, other || back, again])
      await tx.query('UPDATE tally_link SET bring=$2, start_date=$3 WHERE company_id=$1', [p.companyId, bring, startDate])
      if (other || back || bring === 'masters') {
        await tx.query(`DELETE FROM tally_link_opening WHERE company_id=$1 AND ($2 OR part<>'masters')`, [p.companyId, other || back])
        await tx.query(`UPDATE tally_link SET opening_asks='[]' WHERE company_id=$1`, [p.companyId])
      } else if (l.preview && !l.started_at && (bring !== l.bring || startDate !== l.start_date)) await askAgain(tx, p.companyId)
      await audit(tx, p, 'update', 'tally_link', l.id, { company: l.tally_company, sales: l.bring_sales, from: l.sales_from, every: l.every_minutes, paused: l.paused, bring: l.bring, startDate: l.start_date }, { ...s, bring, startDate }, req.ip)
      return view(tx, p.companyId)
    })
  })

  const OpeningIn = ImportIn.pick({ godownMap: true, defaultWh: true, branchId: true })
  /** The plan of a file import, for what the connector read. */
  const openingPlan = async (tx: Tx, p: Principal, l: Link, body: unknown) => {
    const o = l.bring === 'all' && !l.started_at && l.start_date && !l.opening_asks.length ? await openingFile(tx, p.companyId) : null
    if (!o) throw badRequest('Wait until the balances have been read from Tally.')
    const pl = await plan(tx, p, o.file, { xml: '', bring: 'all', date: l.start_date!, ...OpeningIn.parse(body ?? {}) })
    return { file: o.file, pl: { ...pl, warnings: [...o.notes, ...pl.warnings.map(w => w.replace('If you exported closing balances during the year, it is usually', 'During the year it is usually'))] } }
  }
  /** What the balances would post, with the branch and warehouses chosen on the screen. Nothing is changed. */
  app.post('/tally-link/opening', async req => {
    const p = admin(req)
    return withCompany(db, p.companyId, async tx => {
      const l = await linkOf(tx, p.companyId)
      if (!l?.token_hash) throw notFound('Tally connection')
      const { file, pl } = await openingPlan(tx, p, l, req.body)
      return { ...pl, customers: pl.customers.map(({ ledger: _l, ...c }) => c), suppliers: pl.suppliers.map(({ ledger: _l, ...c }) => c), stores: file.godowns.filter(g => file.items.some(i => i.lots.some(x => x.godown === g))) }
    })
  })
  /** The administrator has seen what comes in: from now on it does. The balances, when chosen, are posted here, once. */
  app.post('/tally-link/start', async req => {
    const p = admin(req)
    return withCompany(db, p.companyId, async tx => {
      const l = await linkOf(tx, p.companyId, true)
      if (!l?.token_hash || !l.preview) throw badRequest('Wait until Tally has been read, then check what will come in.')
      if (!l.started_at) {
        if (l.bring === 'all') {
          const { file, pl } = await openingPlan(tx, p, l, req.body)
          if (pl.errors.length) throw badRequest(`Fix these before importing: ${pl.errors.join(' ')}`)
          await execute(tx, p, pl, sha256(`live|${randomUUID()}`), req.ip)
          await remember(tx, p.companyId, l.tally_company, [], [...file.ledgers, ...file.items])
          await note(tx, p.companyId, 'opening', true, { date: l.start_date, totals: pl.totals, notes: pl.warnings.slice(0, 100), bills: pl.counts.openingInvoices + pl.counts.openingBills,
            counts: { customers: pl.counts.newCustomers, suppliers: pl.counts.newSuppliers, accounts: pl.counts.newAccounts, items: pl.counts.newItems, units: pl.units.filter(u => u.create).length } })
        }
        await tx.query('DELETE FROM tally_link_opening WHERE company_id=$1', [p.companyId])
        await tx.query(`UPDATE tally_link SET started_at=now(), started_by=$2, masters_at=NULL, masters_sha=NULL, hold_until=NULL, opening_asks='[]' WHERE company_id=$1`, [p.companyId, p.userId])
        await audit(tx, p, 'start', 'tally_link', l.id, null, { company: l.tally_company, bring: l.bring, startDate: l.bring === 'all' ? l.start_date : null, counts: l.preview.counts }, req.ip)
      }
      return view(tx, p.companyId)
    })
  })
  app.post('/tally-link/sync', async req => {
    const p = admin(req)
    return withCompany(db, p.companyId, async tx => {
      const n = await tx.query('UPDATE tally_link SET asked_at=now(), hold_until=NULL, paused=false WHERE company_id=$1 AND token_hash IS NOT NULL', [p.companyId])
      if (!n.rowCount) throw notFound('Tally connection')
      return view(tx, p.companyId)
    })
  })
  /** What came in stays. The connector finds its key gone and removes itself from the PC. Tally's ids are kept, so connecting again adds nothing twice. */
  app.delete('/tally-link', async req => {
    const p = admin(req)
    return withCompany(db, p.companyId, async tx => {
      await tx.query('DELETE FROM tally_link_opening WHERE company_id=$1', [p.companyId])
      const l = (await tx.query<{ id: string; tally_company: string; pc: string }>('DELETE FROM tally_link WHERE company_id=$1 RETURNING id, tally_company, pc', [p.companyId])).rows[0]
      if (!l) throw notFound('Tally connection')
      await audit(tx, p, 'delete', 'tally_link', l.id, { company: l.tally_company, pc: l.pc }, null, req.ip)
      return view(tx, p.companyId)
    })
  })

  /* ---- the connector ---- */
  await app.register(async agent => {
    agent.removeAllContentTypeParsers()
    agent.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: 64 * MB }, (_req, body, done) => done(null, body))
    const bytes = (req: FastifyRequest) => (Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0))
    const companyOf = async (req: FastifyRequest) => {
      const key = /^Bearer\s+([A-Za-z0-9_-]{20,200})$/.exec(String(req.headers.authorization ?? ''))?.[1]
      const c = key ? (await db.query<{ c: string | null }>('SELECT tally_link_company($1) AS c', [sha256(key)])).rows[0]?.c : null
      if (!c) throw new HttpError(401, 'This connector is no longer connected to PROfixs.', 'tally_link_gone')
      return c
    }
    agent.post('/pair', { bodyLimit: MB }, async req => {
      const q = z.object({ pc: z.string().max(100).default('') }).parse(req.query)
      const code = bytes(req).toString('utf8').trim(), key = newToken()
      const c = code ? (await db.query<{ c: string | null }>('SELECT tally_link_pair($1,$2,$3) AS c', [sha256(code), sha256(key), q.pc])).rows[0]?.c : null
      if (!c) throw new HttpError(400, 'This connector file was already used or is older than 24 hours. Download a new one in PROfixs.', 'code_used')
      return withCompany(db, c, async tx => {
        await audit(tx, { companyId: c, userId: null }, 'connect', 'tally_link', c, null, { pc: q.pc }, req.ip)
        return { key, company: (await tx.query<{ name: string }>('SELECT name FROM company WHERE id=$1', [c])).rows[0]!.name }
      })
    })
    agent.post('/hello', { bodyLimit: 4 * MB }, async req => {
      const c = await companyOf(req)
      const q = z.object({ state: z.enum(['start', 'open', 'closed']) }).parse(req.query)
      const open = q.state === 'open' ? readCompanies(tallyText(bytes(req))) : null
      return withCompany(db, c, async tx => {
        // at the start Tally was not asked yet, so what is known of it stays
        if (q.state === 'start') await tx.query('UPDATE tally_link SET last_seen_at=now() WHERE company_id=$1', [c])
        else await tx.query('UPDATE tally_link SET last_seen_at=now(), tally_open=$2, companies=$3 WHERE company_id=$1', [c, !!open, JSON.stringify(open ?? [])])
        const l = (await linkOf(tx, c))!
        const jobs = open ? jobsFor(l) : []
        return { ask: ASK_COMPANIES, jobs, wait: q.state === 'start' || jobs.length ? 1 : l.started_at ? 30 : 5 }
      })
    })
    const jobOf = (req: FastifyRequest) => {
      const id = z.object({ job: z.string().max(60) }).parse(req.query).job
      const s = /^sales:(\d{4}-\d{2}-\d{2}):(\d{4}-\d{2}-\d{2})$/.exec(id)
      const o = /^open:([a-z]+\d{0,6}):(\d{4}-\d{2}-\d{2})$/.exec(id)
      if (id !== 'masters' && !s && !o) throw badRequest('Unknown job.')
      return { kind: o ? 'opening' as const : s ? 'sales' as const : 'masters' as const, part: o?.[1] ?? '', from: s?.[1] ?? '', to: s?.[2] ?? o?.[2] ?? '' }
    }
    agent.post('/result', async req => {
      const c = await companyOf(req), job = jobOf(req), xml = tallyText(bytes(req))
      const fail = (message: string) => withCompany(db, c, async tx => { const l = await linkOf(tx, c, true); if (l) await failed(tx, l, c, job.kind, message); return { ok: false, message } })
      const no = tallyRefusal(xml)
      // stock by godown that Tally cannot give is asked for item by item instead
      if (no && job.part === 'batches') return withCompany(db, c, async tx => { const l = await linkOf(tx, c, true), p = l && await actingAs(tx, c, l); if (l && p && !l.started_at) await takeOpening(tx, p, l, '<ENVELOPE></ENVELOPE>', job.part, job.to); return { ok: !!p } })
      if (no) return fail(`Tally answered: ${no}`)
      if (!/<ENVELOPE/i.test(xml)) return fail('Tally sent an answer PROfixs cannot read.')
      try {
        return await withCompany(db, c, async tx => {
          const l = await linkOf(tx, c, true)
          // paused, or another company chosen, while Tally was being read: this answer is not wanted any more
          if (!l || l.paused || !l.tally_company || (job.kind === 'sales' && (!l.started_at || !l.bring_sales)) || (job.kind === 'opening' && (l.started_at || l.bring !== 'all'))) return { ok: false }
          const said = /<SVCURRENTCOMPANY[^>]*>([^<]+)</i.exec(xml)?.[1]
          if (said && lc(readCompanyName(said)) !== lc(l.tally_company)) return { ok: false }
          const p = await actingAs(tx, c, l)
          if (!p) throw badRequest('The administrator who started the Tally connection can no longer import. Disconnect and connect Tally again.')
          if (job.kind === 'masters') await takeMasters(tx, p, l, xml); else if (job.kind === 'opening') await takeOpening(tx, p, l, xml, job.part, job.to); else await takeSales(tx, p, l, xml, job.from, job.to)
          return { ok: true }
        })
      } catch (e) {
        req.log.warn({ err: e }, 'tally link')
        return fail(e instanceof HttpError ? e.message : 'PROfixs could not save what Tally sent. It will try again.')
      }
    })
    agent.post('/failed', { bodyLimit: MB }, async req => {
      const c = await companyOf(req), job = jobOf(req)
      await withCompany(db, c, async tx => { const l = await linkOf(tx, c, true); if (l) await failed(tx, l, c, job.kind, 'Tally did not answer in time. It may be busy, or a message may be open in its window.') })
      return { ok: true }
    })
  }, { prefix: '/tally-link/agent' })
}
const readCompanyName = (s: string) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
