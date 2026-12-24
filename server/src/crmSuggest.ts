import type { Tx } from './db.js'
import { SCREEN_PATHS, can, isScreenBased, roleDocsSql, screenCan, type ModuleId, type Principal } from './access.js'
import { crmLimits, crmSql, ownersAllowed } from './crmAccess.js'
import { D } from './money.js'

/*
 * CRM stage 4 (CRM BRD, CRM-11): what to do next with a customer, a deal or a lead, worked out from the company's own invoices,
 * activities and leads by plain rules, no AI. Each suggestion carries the figures it comes from, so the screen can say why.
 * Figures come only from the branches and documents this person may open; a margin only for those who may see cost.
 */
/** How far back the buying habits are read. */
const YEAR = 365
/** Below this many buying days there is no habit to speak of. */
const DAYS_BOUGHT = 4, ITEM_BOUGHT = 3
/** The last 90 days against the 90 before them. */
const PART = 90, DROP = 0.4, MARGIN_DROP = 10
/** Bought together: at least this many other customers, and this share of those who buy the first item. */
const TOGETHER = 3, SHARE = 0.5

export type SuggestKind = 'quiet' | 'repeat' | 'drop' | 'margin' | 'together' | 'pace'
export interface SuggestItem { sku: string; name: string; qty: number; /** how often bought, the usual days between, and the days since the last time */ times: number; every: number; since: number }
export interface Suggestion {
  kind: SuggestKind; /** the customer, or the deal of 'pace' */ id: string; name: string; customerId: string; ownerId: string | null; owner: string | null
  /** the figures of the reason; the screens put them into words */
  p: Record<string, string | number>; items?: SuggestItem[]
  /** when to follow up */ on: string
}

export const suggestionsOn = async (tx: Tx, companyId: string): Promise<boolean> =>
  !!(await tx.query<{ s: boolean }>('SELECT suggestions AS s FROM crm_setting WHERE company_id=$1', [companyId])).rows[0]?.s

/** May this person open the list this API path serves? A role set screen by screen needs that screen itself. */
export const opens = (p: Principal, path: string, ...modules: ModuleId[]) => modules.some(m => can(p, m, 'view')) && (!isScreenBased(p.perms) || screenCan(p.perms, SCREEN_PATHS[path]!.screen, 'view'))
const seesSales = (p: Principal) => opens(p, 'sales-invoices', 'sales', 'finance')
const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }

/** The customers' invoices this person may open; $1 the company, $2 today, $3 their branches (null: all), $4 one customer (null: all). */
const INVOICES = (p: Principal) => `sales_invoice v JOIN party c ON c.company_id=v.company_id AND c.id=v.customer_id
  WHERE v.company_id=$1 AND NOT v.opening AND v.total > v.credited AND v.doc_date > $2::date - ${YEAR} AND v.doc_date <= $2::date AND ($3::text[] IS NULL OR v.branch_id = ANY($3))
    AND ($4::text IS NULL OR v.customer_id=$4) AND c.active AND c.kind='customer' AND c.id <> 'c-walkin' AND c.counterpart_id IS NULL${roleDocsSql(p, 'v')}`

interface Habit { id: string; name: string; ownerId: string | null; owner: string | null; days: number; every: number | null; since: number; usual: string; now: string; before: string; nowDocs: number; beforeDocs: number }
type Again = SuggestItem & { id: string; net: string }
interface Habits { at: number; customers: Habit[]; again: Again[]; margin: { id: string; now: number; before: number }[]; pairs: { id: string; sku: string; name: string; with: string; both: number; of: number }[]; soon: { id: string; owner: string | null; amount: string }[] }

/** A year of invoices, read into the habits of each customer (or of one). */
async function readHabits(tx: Tx, p: Principal, on: string, customerId: string | null): Promise<Habits> {
  const args = [p.companyId, on, p.branches === 'all' ? null : p.branches, customerId]
  const customers = (await tx.query<Habit>(`WITH d AS (SELECT v.customer_id AS id, v.doc_date AS on_day, sum(v.subtotal) AS net, count(*)::int AS docs FROM ${INVOICES(p)} GROUP BY 1, 2),
      g AS (SELECT d.*, d.on_day - lag(d.on_day) OVER (PARTITION BY d.id ORDER BY d.on_day) AS gap FROM d),
      s AS (SELECT id, count(*)::int AS days, percentile_cont(0.5) WITHIN GROUP (ORDER BY gap) AS every, ($2::date - max(on_day))::int AS since, percentile_cont(0.5) WITHIN GROUP (ORDER BY net) AS usual,
              COALESCE(sum(net) FILTER (WHERE on_day > $2::date - ${PART}), 0) AS now, COALESCE(sum(net) FILTER (WHERE on_day <= $2::date - ${PART} AND on_day > $2::date - ${2 * PART}), 0) AS before,
              COALESCE(sum(docs) FILTER (WHERE on_day > $2::date - ${PART}), 0)::int AS "nowDocs", COALESCE(sum(docs) FILTER (WHERE on_day <= $2::date - ${PART} AND on_day > $2::date - ${2 * PART}), 0)::int AS "beforeDocs", max(on_day) AS last FROM g GROUP BY 1)
    SELECT s.id, c.name, u.id AS "ownerId", u.name AS owner, s.days, s.every::float8 AS every, s.since, round(s.usual::numeric, 2)::text AS usual, s.now::text AS now, s.before::text AS before, s."nowDocs", s."beforeDocs"
      FROM s JOIN party c ON c.company_id=$1 AND c.id=s.id
      LEFT JOIN app_user u ON u.company_id=$1 AND u.id=COALESCE(c.salesman_id, (SELECT v.salesman_id FROM sales_invoice v WHERE v.company_id=$1 AND v.customer_id=s.id AND v.salesman_id IS NOT NULL ORDER BY v.doc_date DESC, v.doc_no DESC LIMIT 1))`, args)).rows
  // items a customer buys again and again, and is about to need
  const again = (await tx.query<Again>(`WITH d AS (SELECT v.customer_id AS id, l.sku, v.doc_date AS on_day, sum(l.qty - l.credited_qty) AS qty, sum(l.net) AS net
         FROM (SELECT v.* FROM ${INVOICES(p)}) v JOIN sales_invoice_line l ON l.company_id=v.company_id AND l.invoice_id=v.id WHERE l.qty > l.credited_qty GROUP BY 1, 2, 3),
      g AS (SELECT d.*, d.on_day - lag(d.on_day) OVER (PARTITION BY d.id, d.sku ORDER BY d.on_day) AS gap FROM d),
      s AS (SELECT id, sku, count(*)::int AS times, percentile_cont(0.5) WITHIN GROUP (ORDER BY gap)::float8 AS every, ($2::date - max(on_day))::int AS since,
              percentile_cont(0.5) WITHIN GROUP (ORDER BY qty)::float8 AS qty, sum(net) AS net FROM g GROUP BY 1, 2 HAVING count(*) >= ${ITEM_BOUGHT})
    SELECT s.id, s.sku, i.name, s.times, round(s.every)::int AS every, s.since, round(s.qty::numeric, 2)::float8 AS qty, s.net::text AS net FROM s JOIN item i ON i.company_id=$1 AND i.sku=s.sku AND i.active
     WHERE s.every >= 7 AND s.since BETWEEN s.every - 7 AND 2 * s.every ORDER BY s.net DESC`, args)).rows
  const margin = !can(p, 'finance', 'view') ? [] : (await tx.query<Habits['margin'][number]>(`WITH l AS (SELECT v.customer_id AS id, v.doc_date > $2::date - ${PART} AS now, sum(l.net) AS net, sum(l.delivered_value) AS cost, count(DISTINCT v.id) AS docs
           FROM (SELECT v.* FROM ${INVOICES(p)}) v JOIN sales_invoice_line l ON l.company_id=v.company_id AND l.invoice_id=v.id
          WHERE v.doc_date > $2::date - ${2 * PART} AND l.stock AND l.delivered_qty = l.qty AND l.credited_qty = 0 AND l.delivered_value > 0 AND l.net > 0 GROUP BY 1, 2)
      SELECT a.id, round(100 - 100 * a.cost / a.net, 1)::float8 AS now, round(100 - 100 * b.cost / b.net, 1)::float8 AS before FROM l a JOIN l b ON b.id=a.id AND a.now AND NOT b.now WHERE a.docs >= 2 AND b.docs >= 2`, args)).rows
  // what other customers buy with it. Counted once per customer; no other customer is named.
  const pairs = (await tx.query<Habits['pairs'][number]>(`WITH b AS (SELECT DISTINCT v.customer_id AS id, l.sku FROM (SELECT v.* FROM ${INVOICES(p).replace('AND ($4::text IS NULL OR v.customer_id=$4)', '')}) v
           JOIN sales_invoice_line l ON l.company_id=v.company_id AND l.invoice_id=v.id JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku AND i.active WHERE l.qty > l.credited_qty),
      n AS (SELECT sku, count(*)::int AS n FROM b GROUP BY 1 HAVING count(*) BETWEEN ${TOGETHER} AND 2000),
      two AS (SELECT x.sku AS a, y.sku AS b, count(*)::int AS both FROM b x JOIN n nx ON nx.sku=x.sku JOIN b y ON y.id=x.id AND y.sku <> x.sku JOIN n ny ON ny.sku=y.sku GROUP BY 1, 2 HAVING count(*) >= ${TOGETHER}),
      good AS (SELECT t.a, t.b, t.both, n.n - 1 AS of FROM two t JOIN n ON n.sku=t.a WHERE t.both >= ${SHARE} * (n.n - 1))
    SELECT DISTINCT ON (m.id) m.id, g.b AS sku, ib.name, ia.name AS with, g.both, g.of FROM b m JOIN good g ON g.a=m.sku JOIN item ib ON ib.company_id=$1 AND ib.sku=g.b JOIN item ia ON ia.company_id=$1 AND ia.sku=g.a
     WHERE ($4::text IS NULL OR m.id=$4) AND $2::date IS NOT NULL AND NOT EXISTS (SELECT 1 FROM b h WHERE h.id=m.id AND h.sku=g.b) ORDER BY m.id, g.both::numeric / g.of DESC, g.both DESC, g.b`, args)).rows
  // what the items bought again and again should bring in the next 30 days, at the last price paid
  const soon = customerId ? [] : (await tx.query<Habits['soon'][number]>(`WITH d AS (SELECT v.customer_id AS id, l.sku, v.doc_date AS on_day, sum(l.qty - l.credited_qty) AS qty, max(l.net / l.qty) AS price
         FROM (SELECT v.* FROM ${INVOICES(p)}) v JOIN sales_invoice_line l ON l.company_id=v.company_id AND l.invoice_id=v.id WHERE l.qty > l.credited_qty GROUP BY 1, 2, 3),
      g AS (SELECT d.*, d.on_day - lag(d.on_day) OVER (PARTITION BY d.id, d.sku ORDER BY d.on_day) AS gap FROM d),
      s AS (SELECT id, sku, percentile_cont(0.5) WITHIN GROUP (ORDER BY gap)::numeric AS every, ($2::date - max(on_day))::int AS since, percentile_cont(0.5) WITHIN GROUP (ORDER BY qty)::numeric AS qty, (array_agg(price ORDER BY on_day DESC))[1] AS price
              FROM g GROUP BY 1, 2 HAVING count(*) >= ${ITEM_BOUGHT})
    SELECT s.id, COALESCE(c.salesman_id, (SELECT v.salesman_id FROM sales_invoice v WHERE v.company_id=$1 AND v.customer_id=s.id AND v.salesman_id IS NOT NULL ORDER BY v.doc_date DESC, v.doc_no DESC LIMIT 1)) AS owner,
           sum(round(s.qty * s.price * CASE WHEN s.every - s.since > 0 THEN 1 + floor((30 - (s.every - s.since)) / s.every) ELSE 1 + floor(30 / s.every) END, 2))::text AS amount
      FROM s JOIN party c ON c.company_id=$1 AND c.id=s.id JOIN item i ON i.company_id=$1 AND i.sku=s.sku AND i.active WHERE s.every >= 7 AND s.since <= 2 * s.every AND s.every - s.since <= 30 GROUP BY 1, 2`, args)).rows
  return { at: Date.now(), customers, again, margin, pairs, soon }
}
/** For all customers that takes seconds in a busy company, so it is kept for ten minutes: per company, day, branches and what the
 *  role may see. What changes from one minute to the next (a follow-up, a quotation, an order, an invoice) is always read again. */
const KEEP = 10 * 60_000, kept = new Map<string, Promise<Habits>>()
async function habitsOf(tx: Tx, p: Principal, on: string): Promise<Habits> {
  const key = JSON.stringify([p.companyId, on, p.branches === 'all' ? 'all' : [...p.branches].sort(), can(p, 'finance', 'view'), p.roleDocsOnly ? p.roleId : null]), old = await kept.get(key)?.catch(() => null)
  if (old && Date.now() - old.at < KEEP) return old
  const now = readHabits(tx, p, on, null)
  if (kept.size > 200) kept.clear()
  kept.set(key, now); now.catch(() => kept.delete(key))
  return now
}
/** Whose customer it is now, so that a customer given to a colleague moves with it at once. */
async function ownersNow(tx: Tx, p: Principal): Promise<Map<string, { id: string; name: string }>> {
  return new Map((await tx.query<{ id: string; ownerId: string; owner: string }>(`SELECT c.id, u.id AS "ownerId", u.name AS owner FROM party c JOIN app_user u ON u.id=c.salesman_id WHERE c.company_id=$1`, [p.companyId])).rows.map(r => [r.id, { id: r.ownerId, name: r.owner }]))
}

/** `customerId`: only that one, with all that applies to it. Otherwise the first thing to do for each customer. */
export async function customerSuggestions(tx: Tx, p: Principal, on: string, customerId: string | null = null): Promise<Suggestion[]> {
  if (!seesSales(p)) return []
  const h = customerId ? await readHabits(tx, p, on, customerId) : await habitsOf(tx, p, on)
  const set = async (sql: string, ...more: unknown[]) => new Set((await tx.query<{ id: string }>(sql, [p.companyId, customerId, ...more])).rows.map(r => r.id))
  // somebody already has the next step in hand
  const followed = await set(`SELECT a.rel_id AS id FROM crm_activity a WHERE a.company_id=$1 AND a.status='Open' AND a.rel_kind='customer' AND ($2::text IS NULL OR a.rel_id=$2)
    UNION SELECT x.customer_id FROM crm_activity a JOIN deal x ON x.company_id=a.company_id AND x.id=a.rel_id WHERE a.company_id=$1 AND a.status='Open' AND a.rel_kind='deal' AND ($2::text IS NULL OR x.customer_id=$2)`)
  const quoted = await set(`SELECT DISTINCT q.customer_id AS id FROM quotation q WHERE q.company_id=$1 AND ($2::text IS NULL OR q.customer_id=$2) AND q.status IN ('draft','ready','sent') AND q.valid_until >= $3::date`, on)
  const ordered = await set(`SELECT DISTINCT o.customer_id AS id FROM sales_order o WHERE o.company_id=$1 AND ($2::text IS NULL OR o.customer_id=$2) AND o.status IN ('draft','confirmed','partly_invoiced')`)
  // invoiced since the habits were read: judged again with the next reading
  const bought = customerId ? new Set<string>() : await set(`SELECT DISTINCT v.customer_id AS id FROM sales_invoice v WHERE v.company_id=$1 AND $2::text IS NULL AND v.doc_date >= $4::date - 1 AND v.posted_at > to_timestamp($3)`, h.at / 1000, on)
  // someone kept to their own or their team's records is not given another colleague's customers
  const allowed = await ownersAllowed(tx, p)
  const owners = customerId ? null : await ownersNow(tx, p)
  const mine = h.customers.map(c => { const o = owners?.get(c.id); return o ? { ...c, ownerId: o.id, owner: o.name } : c }).filter(c => !bought.has(c.id) && (customerId || !allowed || !c.ownerId || allowed.includes(c.ownerId))), known = new Map(mine.map(c => [c.id, c]))
  const out: Suggestion[] = []
  const add = (c: Habit, kind: SuggestKind, x: Pick<Suggestion, 'p' | 'items'> & { on?: string }) =>
    out.push({ kind, id: c.id, customerId: c.id, name: c.name, ownerId: c.ownerId, owner: c.owner, on, ...x })

  const quiet = new Set<string>()
  for (const c of mine) {
    if (c.days < DAYS_BOUGHT || !c.every || followed.has(c.id) || ordered.has(c.id)) continue
    if (c.since > Math.max(2 * c.every, c.every + 14)) { quiet.add(c.id); add(c, 'quiet', { p: { every: Math.round(c.every), since: c.since, times: c.days, usual: c.usual } }) }
  }
  const byCustomer = new Map<string, Again[]>()
  for (const r of h.again) { const l = byCustomer.get(r.id); if (l) l.push(r); else byCustomer.set(r.id, [r]) }
  for (const [id, list] of byCustomer) {
    const c = known.get(id)
    if (!c || quiet.has(id) || followed.has(id) || quoted.has(id) || ordered.has(id)) continue
    const due = Math.min(...list.map(i => i.every - i.since))
    add(c, 'repeat', { p: { n: list.length }, items: list.slice(0, 8).map(({ sku, name, qty, times, every, since }) => ({ sku, name, qty, times, every, since })), on: addDays(on, Math.max(0, due - 2)) })
  }
  for (const c of mine) {
    if (quiet.has(c.id) || followed.has(c.id) || c.beforeDocs < 3 || D(c.before).lt(1000)) continue
    const down = D(1).minus(D(c.now).div(c.before))
    if (down.gte(DROP)) add(c, 'drop', { p: { pct: down.times(100).toFixed(0), now: D(c.now).toFixed(2), before: D(c.before).toFixed(2), days: PART } })
  }
  for (const m of h.margin) { const c = known.get(m.id); if (c && !followed.has(c.id) && m.before - m.now >= MARGIN_DROP) add(c, 'margin', { p: { now: m.now, before: m.before, days: PART } }) }
  for (const r of h.pairs) { const c = known.get(r.id); if (c && !quiet.has(c.id) && !quoted.has(c.id)) add(c, 'together', { p: { item: r.name, with: r.with, both: r.both, of: r.of }, items: [{ sku: r.sku, name: r.name, qty: 1, times: 0, every: 0, since: 0 }] }) }

  if (customerId) return out
  const rank: SuggestKind[] = ['quiet', 'repeat', 'drop', 'margin', 'together'], value = new Map(mine.map(c => [c.id, Number(c.now) + Number(c.before)])), first = new Map<string, Suggestion>()
  for (const s of out) { const f = first.get(s.id); if (!f || rank.indexOf(s.kind) < rank.indexOf(f.kind)) first.set(s.id, s) }
  return [...first.values()].sort((a, b) => rank.indexOf(a.kind) - rank.indexOf(b.kind) || value.get(b.id)! - value.get(a.id)! || a.name.localeCompare(b.name))
}

/** What the items customers buy again and again should bring in the next 30 days. */
export async function repeatSoon(tx: Tx, p: Principal, on: string, who: (ownerId: string | null) => boolean): Promise<{ amount: string; customers: number }> {
  if (!seesSales(p)) return { amount: '0.00', customers: 0 }
  const allowed = await ownersAllowed(tx, p), owners = await ownersNow(tx, p)
  const rows = (await habitsOf(tx, p, on)).soon.map(r => ({ ...r, owner: owners.get(r.id)?.id ?? r.owner })).filter(r => (!allowed || !r.owner || allowed.includes(r.owner)) && who(r.owner))
  return { amount: rows.reduce((t, r) => t.plus(r.amount), D(0)).toFixed(2), customers: rows.length }
}

/** An open deal left alone for longer than the deals that were won: how often those had a contact, and how long this one has had none. */
export async function dealSuggestions(tx: Tx, p: Principal, on: string, dealId: string): Promise<Suggestion[]> {
  if (!opens(p, 'deals', 'crm')) return []
  const x = (await tx.query<{ id: string; title: string; customerId: string; ownerId: string | null; owner: string; since: number; followed: boolean }>(`SELECT x.id, x.title, x.customer_id AS "customerId", x.owner_id AS "ownerId", x.owner,
      ($2::date - GREATEST(x.created, (SELECT max(a.done_on) FROM crm_activity a WHERE a.company_id=x.company_id AND a.rel_kind='deal' AND a.rel_id=x.id AND a.status='Done')))::int AS since,
      EXISTS (SELECT 1 FROM crm_activity a WHERE a.company_id=x.company_id AND a.rel_kind='deal' AND a.rel_id=x.id AND a.status='Open') AS followed
    FROM deal x WHERE x.company_id=$1 AND x.id=$3 AND x.stage NOT IN ('Won','Lost')${crmSql(p, 'x', 'deal')}`, [p.companyId, on, dealId])).rows[0]
  if (!x || x.followed) return []
  const won = (await tx.query<{ deals: number; every: number | null }>(`WITH g AS (SELECT a.rel_id, a.done_on - lag(a.done_on) OVER (PARTITION BY a.rel_id ORDER BY a.done_on) AS gap FROM (SELECT DISTINCT a.rel_id, a.done_on FROM crm_activity a
        JOIN deal w ON w.company_id=a.company_id AND w.id=a.rel_id AND w.stage='Won' WHERE a.company_id=$1 AND a.rel_kind='deal' AND a.status='Done' AND a.done_on > $2::date - ${YEAR}) a)
    SELECT count(DISTINCT rel_id) FILTER (WHERE gap IS NOT NULL)::int AS deals, percentile_cont(0.5) WITHIN GROUP (ORDER BY gap)::float8 AS every FROM g`, [p.companyId, on])).rows[0]!
  const limit = (await crmLimits(tx, p.companyId)).inactiveDays, habit = won.deals >= 3 && won.every ? Math.max(1, Math.round(won.every)) : null
  if (x.since <= (habit ?? limit)) return []
  return [{ kind: 'pace', id: x.id, name: x.title, customerId: x.customerId, ownerId: x.ownerId, owner: x.owner, on, p: habit ? { since: x.since, every: habit, deals: won.deals } : { since: x.since } }]
}
