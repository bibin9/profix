import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { cq, withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { requirePerm, requireBranch, notFound, badRequest, conflict, type Principal } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { D, type Decimal } from '../money.js'
import { postJournal } from '../ledger.js'
import { me } from '../app.js'

/* Bank rules and bank statement lines on the server (the same rules as the screens, src/lib/books.ts and cashai.ts).
   A rule: words that must all be in a statement line's narrative, money in or out, and the account it books to (with
   5% VAT split out of an expense or asset if ticked). Rules are tried from the top. Statement lines come from the bank
   file read on Bank & Cash; each is matched once: to a book entry already on the bank account (ticked as on the
   statement), or by posting a receipt against the invoice it pays, a rule's journal or a bank charge first.
   Finance view sees them; finance post changes them. */

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const DIRS = ['Money out', 'Money in', 'Either'] as const
// accounts a rule must not book to: control accounts carry a customer or supplier, or are kept by their own screens
const CONTROL = ['ar', 'ap', 'customer_advance', 'supplier_advance', 'inventory', 'vat_in', 'vat_out', 'grni', 'inter_branch', 'pdc_in', 'pdc_out']

const RULE = `id, name, contains, direction, account, vat, memo, active, priority, used, version`
const LINE = `id, account, to_char(line_date,'YYYY-MM-DD') AS date, narrative, amount::float AS amount, matched_kind AS "matchedKind", matched_key AS "matchedKey", matched_doc AS "matchedDoc"`
type Rule = { id: string; name: string; contains: string[]; direction: typeof DIRS[number]; account: string; vat: boolean; memo: string; active: boolean; priority: number; used: number; version: number }
type Line = { id: string; account: string; date: string; narrative: string; amount: number; matchedKind: string | null; matchedKey: string | null; matchedDoc: string | null }

const RuleIn = z.object({
  name: z.string().trim().max(120).default(''), contains: z.string().max(300).default(''), direction: z.enum(DIRS), account: z.string().min(1, 'Choose the account to book to.').max(20),
  vat: z.boolean().default(false), memo: z.string().trim().max(140).default(''),
})

/** The bank account a statement belongs to: an active bank or cash account. */
async function bankAccount(tx: Tx, companyId: string, code: string) {
  const a = (await tx.query<{ bank: boolean; active: boolean }>('SELECT bank, active FROM account WHERE company_id=$1 AND code=$2', [companyId, code])).rows[0]
  if (!a?.bank || !a.active) throw badRequest('Choose the bank account.')
}
/** The branch a bank line is booked in: the one asked for, else the user's first. */
async function branchFor(tx: Tx, p: Principal, asked?: string) {
  const id = asked ?? (p.branches === 'all' ? (await tx.query<{ id: string }>('SELECT id FROM branch WHERE company_id=$1 ORDER BY code LIMIT 1', [p.companyId])).rows[0]?.id : p.branches[0])
  if (!id) throw badRequest('Choose the branch.')
  if (!(await tx.query('SELECT 1 FROM branch WHERE company_id=$1 AND id=$2', [p.companyId, id])).rowCount) throw notFound('Branch')
  requireBranch(p, id)
  return id
}
const ruleFits = (r: Rule, narrative: string, amount: number) => {
  const n = narrative.toUpperCase()
  return r.active && (r.direction === 'Either' || (r.direction === 'Money out') === (amount < 0)) && r.contains.length > 0 && r.contains.every(w => n.includes(w.toUpperCase()))
}

export async function bankFeedRoutes(app: FastifyInstance) {
  const db = app.db

  /* ---------------- rules ---------------- */
  app.get('/bank-rules', async req => {
    const p = me(req); requirePerm(p, 'finance', 'view')
    return (await cq(db, p.companyId, `SELECT ${RULE} FROM bank_rule WHERE company_id=$1 ORDER BY priority, created_at`, [p.companyId])).rows
  })

  const checkRule = async (tx: Tx, p: Principal, b: z.infer<typeof RuleIn>) => {
    const words = [...new Set(b.contains.split(',').map(w => w.trim().toUpperCase()).filter(Boolean))]
    if (!b.name) throw badRequest('Give the rule a name, for example "DEWA bills".')
    if (!words.length) throw badRequest('Enter the words to look for in the bank narrative, for example DEWA.')
    if (words.length > 10 || words.some(w => w.length > 40)) throw badRequest('Up to 10 words of 40 letters each.')
    const a = (await tx.query<{ type: string; bank: boolean; active: boolean; purpose: string | null }>('SELECT type, bank, active, purpose FROM account WHERE company_id=$1 AND code=$2', [p.companyId, b.account])).rows[0]
    if (!a || !a.active) throw badRequest('Choose the account to book to.')
    if (a.bank) throw badRequest('Choose the account the money is for, not a bank account.')
    if (a.purpose && CONTROL.includes(a.purpose)) throw badRequest('That account is kept by its own screens (customers, suppliers, stock or VAT). Choose an income, expense or other account.')
    if (b.vat && a.type !== 'Expense' && a.type !== 'Asset') throw badRequest('VAT can only be split out of an expense or asset.')
    return words
  }

  app.post('/bank-rules', async req => {
    const p = me(req); requirePerm(p, 'finance', 'post')
    const b = RuleIn.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const words = await checkRule(tx, p, b)
      const id = randomUUID()
      const pr = (await tx.query<{ n: number }>('SELECT coalesce(max(priority), 0)::int + 1 AS n FROM bank_rule WHERE company_id=$1', [p.companyId])).rows[0]!.n
      await tx.query('INSERT INTO bank_rule (company_id, id, name, contains, direction, account, vat, memo, priority, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
        [p.companyId, id, b.name, words, b.direction, b.account, b.vat, b.memo, pr, p.userId])
      await audit(tx, p, 'create', 'bank_rule', id, null, { name: b.name, contains: words, account: b.account }, req.ip)
      return (await tx.query(`SELECT ${RULE} FROM bank_rule WHERE company_id=$1 AND id=$2`, [p.companyId, id])).rows[0]
    })
  })

  app.put('/bank-rules/:id', async req => {
    const p = me(req); requirePerm(p, 'finance', 'post')
    const id = (req.params as { id: string }).id
    const b = RuleIn.extend({ version: z.number().int() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const before = (await tx.query<Rule>(`SELECT ${RULE} FROM bank_rule WHERE company_id=$1 AND id=$2`, [p.companyId, id])).rows[0]
      if (!before) throw notFound('Bank rule')
      const words = await checkRule(tx, p, b)
      const r = await tx.query('UPDATE bank_rule SET name=$3, contains=$4, direction=$5, account=$6, vat=$7, memo=$8, version=version+1 WHERE company_id=$1 AND id=$2 AND version=$9',
        [p.companyId, id, b.name, words, b.direction, b.account, b.vat, b.memo, b.version])
      if (!r.rowCount) throw conflict('Someone else changed this rule. Open it again.')
      await audit(tx, p, 'update', 'bank_rule', id, { name: before.name, contains: before.contains, account: before.account }, { name: b.name, contains: words, account: b.account }, req.ip)
      return (await tx.query(`SELECT ${RULE} FROM bank_rule WHERE company_id=$1 AND id=$2`, [p.companyId, id])).rows[0]
    })
  })

  app.post('/bank-rules/:id/toggle', async req => {
    const p = me(req); requirePerm(p, 'finance', 'post')
    const id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, async tx => {
      const r = (await tx.query<{ active: boolean }>('UPDATE bank_rule SET active = NOT active, version=version+1 WHERE company_id=$1 AND id=$2 RETURNING active', [p.companyId, id])).rows[0]
      if (!r) throw notFound('Bank rule')
      await audit(tx, p, 'update', 'bank_rule', id, { active: !r.active }, { active: r.active }, req.ip)
      return { active: r.active }
    })
  })

  /** Move a rule one place up (-1) or down (1) in the order rules are tried. */
  app.post('/bank-rules/:id/move', async req => {
    const p = me(req); requirePerm(p, 'finance', 'post')
    const id = (req.params as { id: string }).id
    const b = z.object({ dir: z.union([z.literal(-1), z.literal(1)]) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const list = (await tx.query<{ id: string; priority: number }>('SELECT id, priority FROM bank_rule WHERE company_id=$1 ORDER BY priority, created_at FOR UPDATE', [p.companyId])).rows
      const i = list.findIndex(r => r.id === id)
      if (i < 0) throw notFound('Bank rule')
      const j = i + b.dir
      if (j < 0 || j >= list.length) return { moved: false }
      // renumber in order, then swap the two
      const order = list.map(r => r.id); [order[i], order[j]] = [order[j]!, order[i]!]
      for (const [k, rid] of order.entries()) await tx.query('UPDATE bank_rule SET priority=$3 WHERE company_id=$1 AND id=$2', [p.companyId, rid, k + 1])
      await audit(tx, p, 'update', 'bank_rule', id, { position: i + 1 }, { position: j + 1 }, req.ip)
      return { moved: true }
    })
  })

  /* ---------------- statement lines ---------------- */
  app.get('/bank-feed', async req => {
    const p = me(req); requirePerm(p, 'finance', 'view')
    return (await cq(db, p.companyId, `SELECT ${LINE} FROM bank_feed_line WHERE company_id=$1 ORDER BY line_date, imported_at, id`, [p.companyId])).rows
  })

  /** Lines read from a bank file. A line already in (same account, date and amount, the narrative the same once spaces are
   *  taken out, or the same first 20 letters, since banks wrap or cut it) is skipped. */
  app.post('/bank-feed/import', async req => {
    const p = me(req); requirePerm(p, 'finance', 'post')
    const b = z.object({
      account: z.string().min(1), format: z.string().max(20).default(''), skipped: z.number().int().min(0).default(0),
      lines: z.array(z.object({ date: z.string().default(''), narrative: z.string().max(2000).default(''), amount: z.number().default(0) })).max(5000),
    }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      await bankAccount(tx, p.companyId, b.account)
      const flat = (n: string) => n.replace(/\s+/g, '')
      const same = (a: string, c: string) => a === c || (Math.min(a.length, c.length) >= 20 && a.slice(0, 20) === c.slice(0, 20))
      const have = new Map<string, string[]>()
      const put = (date: string, amount: string, narr: string) => { const k = `${date}|${amount}`; have.set(k, [...(have.get(k) ?? []), flat(narr)]) }
      for (const f of (await tx.query<{ date: string; amount: string; narrative: string }>(`SELECT to_char(line_date,'YYYY-MM-DD') AS date, amount::text AS amount, narrative FROM bank_feed_line WHERE company_id=$1 AND account=$2`, [p.companyId, b.account])).rows) put(f.date, D(f.amount).toFixed(2), f.narrative)
      let added = 0, skipped = b.skipped
      for (const l of b.lines) {
        const amount = D(Number.isFinite(l.amount) ? l.amount : 0).toDecimalPlaces(2)
        if (!dateStr.safeParse(l.date).success || amount.isZero() || amount.abs().gt('999999999999')) { skipped++; continue }
        const narrative = l.narrative.replace(/\s+/g, ' ').trim().toUpperCase().slice(0, 120)
        if ((have.get(`${l.date}|${amount.toFixed(2)}`) ?? []).some(n => same(n, flat(narrative)))) { skipped++; continue }
        put(l.date, amount.toFixed(2), narrative)
        await tx.query('INSERT INTO bank_feed_line (company_id, id, account, line_date, narrative, amount, format, imported_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
          [p.companyId, randomUUID(), b.account, l.date, narrative, amount.toFixed(2), b.format, p.userId])
        added++
      }
      if (!added && !skipped) throw badRequest('No statement lines found. A CSV or Excel file needs columns for date, description and amount (or debit and credit).')
      if (!added) throw badRequest(`${b.format || 'The'} statement read, but nothing new: ${skipped} line${skipped === 1 ? ' was' : 's were'} blank or already imported.`)
      await audit(tx, p, 'import', 'bank_feed', b.account, null, { format: b.format, added, skipped }, req.ip)
      return { added, skipped }
    })
  })

  const Match = z.object({ lineId: z.string().min(1), kind: z.enum(['ledger', 'receipt', 'charge', 'rule']), key: z.string().max(80).optional(), invoiceId: z.string().optional(), ruleId: z.string().optional(), branchId: z.string().optional() })

  /** Match statement lines: one, or the sure ones together (all or none). */
  app.post('/bank-feed/match', async req => {
    const p = me(req); requirePerm(p, 'finance', 'post')
    const b = z.object({ items: z.array(Match).min(1).max(500) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const out: { lineId: string; kind: string; docNo: string }[] = []
      for (const m of b.items) {
        const f = (await tx.query<Line>(`SELECT ${LINE} FROM bank_feed_line WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, m.lineId])).rows[0]
        if (!f) throw notFound('Statement line')
        if (f.matchedKind) throw conflict(`"${f.narrative}" is already matched to ${f.matchedDoc}.`)
        const amt = D(f.amount).toDecimalPlaces(2), gross = amt.abs(), out_ = amt.isNeg()
        let key = '', docNo = ''
        if (m.kind === 'ledger') {
          if (!m.key) throw badRequest('Choose the book entry.')
          const j = (await tx.query<{ doc_no: string; net: string; date: string }>(`SELECT j.doc_no, sum(l.debit - l.credit)::text AS net, to_char(j.journal_date,'YYYY-MM-DD') AS date FROM journal j
              JOIN journal_line l ON l.company_id=j.company_id AND l.journal_id=j.id WHERE j.company_id=$1 AND j.id=$2 AND l.account=$3 GROUP BY j.doc_no, j.journal_date`, [p.companyId, m.key, f.account])).rows[0]
          if (!j) throw badRequest('That entry is not on this bank account.')
          if (!D(j.net).eq(amt)) throw conflict(`${j.doc_no} is ${D(j.net).toFixed(2)} on the bank; the statement line is ${amt.toFixed(2)}.`)
          if ((await tx.query('SELECT 1 FROM bank_feed_line WHERE company_id=$1 AND account=$2 AND matched_key=$3', [p.companyId, f.account, m.key])).rowCount) throw conflict(`${j.doc_no} is already matched to another statement line.`)
          key = m.key; docNo = j.doc_no
        } else if (m.kind === 'receipt') {
          if (out_) throw badRequest('Only money in can be a receipt.')
          const inv = (await tx.query<{ id: string; doc_no: string; customer_id: string; total: string; paid: string; credited: string; branch_id: string; currency: string | null; name: string }>(
            `SELECT i.id, i.doc_no, i.customer_id, i.total, i.paid, i.credited, i.branch_id, i.currency, c.name FROM sales_invoice i JOIN party c ON c.company_id=i.company_id AND c.id=i.customer_id
              WHERE i.company_id=$1 AND i.id=$2 FOR UPDATE OF i`, [p.companyId, m.invoiceId ?? ''])).rows[0]
          if (!inv) throw badRequest('Choose the invoice.')
          if (inv.currency) throw badRequest(`${inv.doc_no} is in ${inv.currency}. Record it on the invoice as a foreign-currency receipt, then match the line to it.`)
          requireBranch(p, inv.branch_id)
          const open = D(inv.total).minus(inv.paid).minus(inv.credited)
          if (!open.gt(0)) throw conflict(`${inv.doc_no} is already settled.`)
          const alloc: Decimal = open.lt(gross) ? open : gross, advance = gross.minus(alloc)
          const id = randomUUID()
          docNo = await nextDocNo(tx, p.companyId, 'RCT', f.date)
          await tx.query(`INSERT INTO customer_receipt (company_id, id, doc_no, doc_date, customer_id, bank_account, amount, advance, reference, branch_id, posted_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
            [p.companyId, id, docNo, f.date, inv.customer_id, f.account, gross.toFixed(2), advance.toFixed(2), f.narrative.slice(0, 60), inv.branch_id, p.userId])
          await tx.query('INSERT INTO customer_receipt_allocation (company_id, receipt_id, invoice_id, amount) VALUES ($1,$2,$3,$4)', [p.companyId, id, inv.id, alloc.toFixed(2)])
          await tx.query('UPDATE sales_invoice SET paid = paid + $3 WHERE company_id=$1 AND id=$2', [p.companyId, inv.id, alloc.toFixed(2)])
          const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: f.date, branchId: inv.branch_id, sourceType: 'customer_receipt', sourceId: id,
            narration: `Receipt ${docNo} from ${inv.name} (bank statement: ${f.narrative})`.slice(0, 200),
            lines: [{ account: f.account, debit: gross }, { purpose: 'ar', credit: alloc, partyId: inv.customer_id }, { purpose: 'customer_advance', credit: advance, partyId: inv.customer_id }] })
          key = j!.id
          await audit(tx, p, 'post', 'customer_receipt', id, null, { docNo, customerId: inv.customer_id, amount: gross.toFixed(2), from: 'bank statement' }, req.ip)
        } else if (m.kind === 'rule') {
          const r = (await tx.query<Rule>(`SELECT ${RULE} FROM bank_rule WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, m.ruleId ?? ''])).rows[0]
          if (!r) throw badRequest('That bank rule no longer exists.')
          if (!ruleFits(r, f.narrative, f.amount)) throw conflict(`Bank rule "${r.name}" does not fit "${f.narrative}"${r.active ? '' : ': it is switched off'}.`)
          const net = r.vat ? gross.div('1.05').toDecimalPlaces(2) : gross, vat = gross.minus(net)
          const branchId = await branchFor(tx, p, m.branchId)
          const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: f.date, branchId, sourceType: 'bank_rule', sourceId: f.id,
            narration: `${r.memo || r.name}: ${f.narrative}`.slice(0, 140),
            lines: out_ ? [{ account: r.account, debit: net }, { purpose: 'vat_in', debit: vat }, { account: f.account, credit: gross }]
              : [{ account: f.account, debit: gross }, { account: r.account, credit: net }, { purpose: 'vat_out', credit: vat }] })
          key = j!.id; docNo = j!.docNo
          await tx.query('UPDATE bank_rule SET used = used + 1 WHERE company_id=$1 AND id=$2', [p.companyId, r.id])
        } else {
          if (!out_) throw badRequest('A bank charge is money out.')
          const branchId = await branchFor(tx, p, m.branchId)
          const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: f.date, branchId, sourceType: 'bank_charge', sourceId: f.id,
            narration: `Bank charges: ${f.narrative}`.slice(0, 140), lines: [{ purpose: 'bank_charges', debit: gross }, { account: f.account, credit: gross }] })
          key = j!.id; docNo = j!.docNo
        }
        // the entry is on the statement now: tick it on the reconciliation
        await tx.query('INSERT INTO bank_rec_cleared (company_id, account, entry_key, cleared_by) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [p.companyId, f.account, key, p.userId])
        const u = await tx.query(`UPDATE bank_feed_line SET matched_kind=$3, matched_key=$4, matched_doc=$5, matched_by=$6, matched_at=now() WHERE company_id=$1 AND id=$2 AND matched_kind IS NULL`,
          [p.companyId, f.id, m.kind, key, docNo, p.userId])
        if (!u.rowCount) throw conflict('That statement line was matched meanwhile.')
        await audit(tx, p, 'match', 'bank_feed_line', f.id, null, { kind: m.kind, docNo, narrative: f.narrative, amount: amt.toFixed(2) }, req.ip)
        out.push({ lineId: f.id, kind: m.kind, docNo })
      }
      return { matched: out }
    })
  })
}
