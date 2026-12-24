import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { requirePerm, requireBranch, canBranch, badRequest, conflict, forbidden, type Principal, type Perms } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { D, parseDec, Decimal } from '../money.js'
import { postJournal } from '../ledger.js'
import { today } from '../stock.js'
import { me } from '../app.js'
import { SESSION_COOKIE } from '../session.js'
import { sha256 } from '../password.js'
import { withArticle } from '../orderWords.js'

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const docDate = dateStr.optional().transform((v, ctx) => {
  const d = v ?? today()
  if (d > today()) { ctx.addIssue({ code: 'custom', message: 'The date cannot be in the future.' }); return z.NEVER }
  return d
})
const amt = (field: string) => z.union([z.string(), z.number()]).transform((v, ctx) => {
  try {
    const d = parseDec(v, field, { min: 0, dp: 2, max: '999999999999' })
    if (d.isZero()) throw new Error(`${field} must be more than zero`)
    return d
  } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
})

interface Sister { companyId: string; name: string; userId: string; roleName: string; perms: Perms; current: boolean }

/** The group companies the signed-in person can open, with their user and role in each (one sign-in for the group). */
async function sisters(tx: Tx, token: string): Promise<Sister[]> {
  const r = await tx.query<{ company_id: string; name: string; user_id: string; role_name: string; perms: Perms; current: boolean }>(
    'SELECT company_id, name, user_id, role_name, perms, current FROM auth_companies($1)', [sha256(token)])
  return r.rows.map(x => ({ companyId: x.company_id, name: x.name, userId: x.user_id, roleName: x.role_name, perms: x.perms, current: x.current }))
}

const scope = (tx: Tx, companyId: string) => tx.query(`SELECT set_config('app.company_id', $1, true)`, [companyId])

/** Account code for a purpose in one company. Read each time: the cache in the ledger is per transaction, not per company. */
async function acct(tx: Tx, companyId: string, purpose: string, label: string, companyName: string): Promise<string> {
  const r = await tx.query<{ code: string }>('SELECT code FROM account WHERE company_id=$1 AND purpose=$2 AND active', [companyId, purpose])
  if (!r.rows[0]) throw badRequest(`${companyName} has no active ${label} account. Ask Finance there to check the chart of accounts.`)
  return r.rows[0].code
}

/** An account given by code must exist, be active, not be a bank or system account and be of the expected nature. */
async function ownAccount(tx: Tx, companyId: string, code: string, type: 'Income' | 'Expense', companyName: string): Promise<string> {
  const r = await tx.query<{ code: string; type: string; active: boolean; bank: boolean; system: boolean }>(
    'SELECT code, type, active, bank, system FROM account WHERE company_id=$1 AND code=$2', [companyId, code])
  const a = r.rows[0]
  if (!a || !a.active) throw badRequest(`Account ${code} is not an active account in ${companyName}.`)
  if (a.type !== type) throw badRequest(`Account ${code} in ${companyName} is not ${withArticle(type.toLowerCase())} account.`)
  if (a.bank) throw badRequest(`Account ${code} is a bank or cash account; pick ${withArticle(type.toLowerCase())} account.`)
  return a.code
}

/** The branch a person works in, in a company: the one asked for if they may, else their first branch. */
async function branchFor(tx: Tx, companyId: string, userId: string, asked?: string): Promise<string> {
  const u = (await tx.query<{ all_branches: boolean }>('SELECT all_branches FROM app_user WHERE company_id=$1 AND id=$2', [companyId, userId])).rows[0]
  if (!u) throw forbidden('You do not have access to that company.')
  const r = await tx.query<{ id: string }>(
    u.all_branches
      ? `SELECT id FROM branch WHERE company_id=$1 AND active ORDER BY code`
      : `SELECT b.id FROM branch b JOIN user_branch ub ON ub.company_id=b.company_id AND ub.branch_id=b.id AND ub.user_id=$2 WHERE b.company_id=$1 AND b.active ORDER BY b.code`,
    u.all_branches ? [companyId] : [companyId, userId])
  const ids = r.rows.map(x => x.id)
  if (asked) { if (!ids.includes(asked)) throw badRequest('You do not have access to that branch of the group company.'); return asked }
  if (!ids.length) throw forbidden('You have no branch in that company.')
  return ids[0]!
}

type Charge = { id: string; docNo: string; direction: 'out' | 'in'; peerCompany: string; peerName: string; date: string; branchId: string; memo: string; account: string; net: string; vat: string; total: string; settled: string; open: string; journalId: string }
const CHARGE_COLS = `id, doc_no AS "docNo", direction, peer_company AS "peerCompany", peer_name AS "peerName", doc_date AS date, branch_id AS "branchId", memo, account,
  net, vat, total, settled, total - settled AS open, journal_id AS "journalId"`

/** Document prefix from the issuing company's initials, so the same number never means two documents in one list: IC-MCT for Marwa Coast Trading LLC. */
const initials = (name: string) => name.split(/\s+/).filter(w => /^[A-Za-z]/.test(w) && !/^(llc|l\.l\.c\.?|fze|fzco|fzc|fz-llc|co\.?|ltd\.?|the|and|&)$/i.test(w)).map(w => w[0]!.toUpperCase()).join('').slice(0, 4) || 'CO'

const finPost = (perms: Perms) => perms.finance?.includes('post') ?? false

/**
 * Inter-company charges and netting between the companies of one group. The person posting needs finance
 * posting rights in both companies; each company's books get their own journal, in one transaction.
 */
export async function intercoRoutes(app: FastifyInstance) {
  const db = app.db
  const tokenOf = (req: { cookies: Record<string, string | undefined> }) => req.cookies[SESSION_COOKIE] ?? ''

  /** Per sister company: what it owes us, what we owe it, the net, and the open documents; plus nettings. */
  app.get('/interco', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    return withCompany(db, p.companyId, async tx => {
      const sis = (await sisters(tx, tokenOf(req))).filter(s => !s.current)
      const charges = (await tx.query<Charge>(`SELECT ${CHARGE_COLS} FROM interco_charge WHERE company_id=$1 ORDER BY doc_date DESC, doc_no DESC`, [p.companyId])).rows
      const nettings = (await tx.query(`SELECT id, doc_no AS "docNo", peer_company AS "peerCompany", peer_name AS "peerName", net_date AS date, amount, journal_id AS "journalId"
        FROM interco_netting WHERE company_id=$1 ORDER BY net_date DESC, doc_no DESC`, [p.companyId])).rows
      const peers = new Map<string, { companyId: string; name: string; canPost: boolean; dueFromThem: Decimal; dueToThem: Decimal }>()
      for (const s of sis) peers.set(s.companyId, { companyId: s.companyId, name: s.name, canPost: finPost(s.perms) && finPost(p.perms), dueFromThem: D(0), dueToThem: D(0) })
      for (const c of charges) {
        const e = peers.get(c.peerCompany) ?? { companyId: c.peerCompany, name: c.peerName, canPost: false, dueFromThem: D(0), dueToThem: D(0) }
        if (c.direction === 'out') e.dueFromThem = e.dueFromThem.plus(c.open); else e.dueToThem = e.dueToThem.plus(c.open)
        peers.set(c.peerCompany, e)
      }
      return {
        companies: [...peers.values()].map(e => {
          const net = e.dueFromThem.minus(e.dueToThem), canNet = Decimal.min(e.dueFromThem, e.dueToThem)
          return {
            companyId: e.companyId, name: e.name, canPost: e.canPost,
            dueFromThem: e.dueFromThem.toFixed(2), dueToThem: e.dueToThem.toFixed(2), net: net.abs().toFixed(2), canNet: canNet.toFixed(2),
            position: net.gt(0) ? 'they_owe_us' : net.lt(0) ? 'we_owe_them' : 'even',
            summary: net.gt(0) ? `${e.name} owes us AED ${net.toFixed(2)} after netting.` : net.lt(0) ? `We owe ${e.name} AED ${net.abs().toFixed(2)} after netting.` : `Nothing is owed either way with ${e.name}.`,
            actions: [...(e.canPost ? ['charge'] : []), ...(e.canPost && canNet.gt(0) ? ['net'] : [])],
          }
        }),
        charges, nettings,
      }
    })
  })

  /** Raise a charge on a sister company: income and a receivable here, the expense and a payable there. */
  app.post('/interco/charges', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const b = z.object({
      toCompanyId: z.string().min(1), date: docDate, memo: z.string().trim().min(3, 'Say what the charge is for').max(300),
      net: amt('Amount'), vat: z.boolean().default(false), branchId: z.string().optional(), peerBranchId: z.string().optional(),
      incomeAccount: z.string().optional(), expenseAccount: z.string().optional(),
    }).parse(req.body)
    if (b.toCompanyId === p.companyId) throw badRequest('Pick another company of the group, not this one.')
    return withCompany(db, p.companyId, async tx => {
      const all = await sisters(tx, tokenOf(req))
      const here = all.find(s => s.current)!, peer = all.find(s => s.companyId === b.toCompanyId)
      if (!peer) throw forbidden('You do not have access to that company. Ask its Owner to add you there.')
      if (!finPost(peer.perms)) throw forbidden(`You can post accounts here but not in ${peer.name}. Ask its Owner for finance posting rights there.`)
      const branchId = b.branchId ?? await branchFor(tx, p.companyId, p.userId)
      requireBranch(p, branchId)
      let vat = D(0)
      if (b.vat) {
        const t = (await tx.query<{ rate: string; active: boolean }>(`SELECT rate, active FROM tax_code WHERE company_id=$1 AND code='SR'`, [p.companyId])).rows[0]
        if (!t?.active) throw badRequest('The standard VAT code SR is not set up here.')
        vat = b.net.mul(D(t.rate).div(100)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      }
      const total = b.net.plus(vat)
      const id = randomUUID(), docNo = await nextDocNo(tx, p.companyId, 'IC', b.date, `IC-${initials(here.name)}`)
      // Our side: Dr Due from group companies, Cr Inter-company income (or the account chosen), Cr VAT output.
      const ar = await acct(tx, p.companyId, 'interco_ar', 'Due from Group Companies', here.name)
      const inc = b.incomeAccount ? await ownAccount(tx, p.companyId, b.incomeAccount, 'Income', here.name) : await acct(tx, p.companyId, 'interco_income', 'Inter-company Income', here.name)
      const lines = [{ account: ar, debit: total, narration: `${docNo} to ${peer.name}` }, { account: inc, credit: b.net }]
      if (vat.gt(0)) lines.push({ account: await acct(tx, p.companyId, 'vat_out', 'VAT Output', here.name), credit: vat })
      const j1 = (await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId, sourceType: 'interco_charge', sourceId: id, narration: `Inter-company charge ${docNo} to ${peer.name}: ${b.memo}`, lines }))!
      await tx.query(`INSERT INTO interco_charge (company_id, id, doc_no, direction, peer_company, peer_name, doc_date, branch_id, memo, account, net, vat, total, journal_id, created_by)
        VALUES ($1,$2,$3,'out',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [p.companyId, id, docNo, peer.companyId, peer.name, b.date, branchId, b.memo, inc, b.net.toFixed(2), vat.toFixed(2), total.toFixed(2), j1.id, p.userId])
      await audit(tx, p, 'interco_charge', 'interco_charge', id, null, { docNo, to: peer.companyId, total: total.toFixed(2) }, req.ip)
      // Their side, in the same transaction: Dr expense, Dr VAT input, Cr Due to group companies.
      await scope(tx, peer.companyId)
      const peerBranch = await branchFor(tx, peer.companyId, peer.userId, b.peerBranchId)
      const ap = await acct(tx, peer.companyId, 'interco_ap', 'Due to Group Companies', peer.name)
      const exp = b.expenseAccount ? await ownAccount(tx, peer.companyId, b.expenseAccount, 'Expense', peer.name) : await acct(tx, peer.companyId, 'interco_expense', 'Inter-company Charges', peer.name)
      const pl = [{ account: exp, debit: b.net }, { account: ap, credit: total, narration: `${docNo} from ${here.name}` }]
      if (vat.gt(0)) pl.push({ account: await acct(tx, peer.companyId, 'vat_in', 'VAT Input', peer.name), debit: vat })
      const j2 = (await postJournal(tx, { companyId: peer.companyId, userId: peer.userId, date: b.date, branchId: peerBranch, sourceType: 'interco_charge', sourceId: id, narration: `Inter-company charge ${docNo} from ${here.name}: ${b.memo}`, lines: pl }))!
      await tx.query(`INSERT INTO interco_charge (company_id, id, doc_no, direction, peer_company, peer_name, doc_date, branch_id, memo, account, net, vat, total, journal_id, created_by)
        VALUES ($1,$2,$3,'in',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [peer.companyId, id, docNo, p.companyId, here.name, b.date, peerBranch, b.memo, exp, b.net.toFixed(2), vat.toFixed(2), total.toFixed(2), j2.id, peer.userId])
      await audit(tx, { ...p, companyId: peer.companyId, userId: peer.userId } as Principal, 'interco_charge', 'interco_charge', id, null, { docNo, from: p.companyId, total: total.toFixed(2) }, req.ip)
      await scope(tx, p.companyId)
      return { id, docNo, net: b.net.toFixed(2), vat: vat.toFixed(2), total: total.toFixed(2), journalNo: j1.docNo, peerJournalNo: j2.docNo,
        message: `${docNo} raised on ${peer.name} for AED ${total.toFixed(2)}; it is in their books as a payable.` }
    })
  })

  /** Net what a sister owes us against what we owe it, in both companies' books; documents are cleared oldest first. */
  app.post('/interco/net', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const b = z.object({ companyId: z.string().min(1), date: docDate, amount: amt('Amount').optional() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const all = await sisters(tx, tokenOf(req))
      const here = all.find(s => s.current)!, peer = all.find(s => s.companyId === b.companyId)
      if (b.companyId === p.companyId) throw badRequest('Pick another company of the group, not this one.')
      if (!peer) throw forbidden('You do not have access to that company. Ask its Owner to add you there.')
      if (!finPost(peer.perms)) throw forbidden(`You can post accounts here but not in ${peer.name}. Ask its Owner for finance posting rights there.`)
      const open = async (company: string, other: string, dir: 'out' | 'in') => (await tx.query<Charge>(
        `SELECT ${CHARGE_COLS} FROM interco_charge WHERE company_id=$1 AND peer_company=$2 AND direction=$3 AND total > settled ORDER BY doc_date, doc_no FOR UPDATE`, [company, other, dir])).rows
      const ours = { out: await open(p.companyId, peer.companyId, 'out'), in: await open(p.companyId, peer.companyId, 'in') }
      const total = (r: Charge[]) => r.reduce((s, x) => s.plus(x.open), D(0))
      const most = Decimal.min(total(ours.out), total(ours.in))
      if (most.isZero()) throw conflict(total(ours.out).isZero() ? `${peer.name} owes us nothing to net.` : `We owe ${peer.name} nothing to net.`)
      const amount = b.amount ?? most
      if (amount.gt(most)) throw conflict(`At most AED ${most.toFixed(2)} can be netted: the smaller of what ${peer.name} owes us and what we owe it.`)
      const id = randomUUID(), docNo = await nextDocNo(tx, p.companyId, 'ICN', b.date, `ICN-${initials(here.name)}`)
      const settle = async (company: string, rows: Charge[]) => {
        let left = amount
        for (const r of rows) {
          if (left.isZero()) break
          const take = Decimal.min(left, D(r.open))
          await tx.query('UPDATE interco_charge SET settled = settled + $3 WHERE company_id=$1 AND id=$2', [company, r.id, take.toFixed(2)])
          left = left.minus(take)
        }
      }
      const post = async (company: string, name: string, userId: string, branchId: string, otherName: string) => {
        const ar = await acct(tx, company, 'interco_ar', 'Due from Group Companies', name), ap = await acct(tx, company, 'interco_ap', 'Due to Group Companies', name)
        return (await postJournal(tx, { companyId: company, userId, date: b.date, branchId, sourceType: 'interco_netting', sourceId: id,
          narration: `Inter-company netting ${docNo} with ${otherName}`, lines: [{ account: ap, debit: amount }, { account: ar, credit: amount }] }))!
      }
      const branchId = await branchFor(tx, p.companyId, p.userId)
      if (!canBranch(p, branchId)) throw forbidden('You have no branch here.')
      const j1 = await post(p.companyId, here.name, p.userId, branchId, peer.name)
      await settle(p.companyId, ours.out); await settle(p.companyId, ours.in)
      await tx.query(`INSERT INTO interco_netting (company_id, id, doc_no, peer_company, peer_name, net_date, amount, journal_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [p.companyId, id, docNo, peer.companyId, peer.name, b.date, amount.toFixed(2), j1.id, p.userId])
      await audit(tx, p, 'interco_netting', 'interco_netting', id, null, { docNo, with: peer.companyId, amount: amount.toFixed(2) }, req.ip)
      await scope(tx, peer.companyId)
      const theirs = { out: await open(peer.companyId, p.companyId, 'out'), in: await open(peer.companyId, p.companyId, 'in') }
      const peerBranch = await branchFor(tx, peer.companyId, peer.userId)
      const j2 = await post(peer.companyId, peer.name, peer.userId, peerBranch, here.name)
      await settle(peer.companyId, theirs.out); await settle(peer.companyId, theirs.in)
      await tx.query(`INSERT INTO interco_netting (company_id, id, doc_no, peer_company, peer_name, net_date, amount, journal_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [peer.companyId, id, docNo, p.companyId, here.name, b.date, amount.toFixed(2), j2.id, peer.userId])
      await audit(tx, { ...p, companyId: peer.companyId, userId: peer.userId } as Principal, 'interco_netting', 'interco_netting', id, null, { docNo, with: p.companyId, amount: amount.toFixed(2) }, req.ip)
      await scope(tx, p.companyId)
      return { id, docNo, amount: amount.toFixed(2), journalNo: j1.docNo, peerJournalNo: j2.docNo, message: `AED ${amount.toFixed(2)} netted with ${peer.name} in both companies' books.` }
    })
  })
}
