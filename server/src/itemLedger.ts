import type { Tx } from './db.js'
import { D, r2, Decimal } from './money.js'
import { badRequest, conflict, forbidden, can, type Principal } from './access.js'
import { audit } from './audit.js'
import { postJournal, type PostLine } from './ledger.js'
import { ledgerRoots } from './ledgercode.js'
import { today } from './stock.js'
import { LEDGER_KINDS, LEDGER_RULES, type ItemLedgers, type LedgerKind } from './itemLedgerKinds.js'

type Amount = { sku: string; value: Decimal }
export interface ItemPosting {
  /** The items' own cost centres, read with it: a journal needs both. */
  costCentres: Map<string, string>
  /** Where this item's entry of this kind goes: `{ account }` when the item names one, else `{ purpose }`, the usual account. */
  to: (kind: LedgerKind, sku: string) => Pick<PostLine, 'purpose' | 'account' | 'item'>
  /** One total over several items, split by ledger: a single line where all are on the usual account, as before. A part that
   *  comes out below zero goes on the other side. */
  split: (kind: LedgerKind, side: 'debit' | 'credit', rows: Amount[], extra?: Pick<PostLine, 'partyId' | 'branchId'>) => PostLine[]
}
/** The own ledgers (and cost centres) of these items, read once for a journal. */
export async function itemPosting(tx: Tx, companyId: string, skus: string[]): Promise<ItemPosting> {
  const own = new Map<string, ItemLedgers>()
  const costCentres = new Map<string, string>()
  if (skus.length)
    for (const r of (await tx.query<{ sku: string; ledgers: ItemLedgers; cc: string | null }>(
      `SELECT sku, ledgers, cost_centre AS cc FROM item WHERE company_id=$1 AND sku = ANY($2) AND (ledgers <> '{}'::jsonb OR cost_centre IS NOT NULL)`, [companyId, [...new Set(skus)]])).rows) {
      own.set(r.sku, r.ledgers)
      if (r.cc) costCentres.set(r.sku, r.cc)
    }
  const to: ItemPosting['to'] = (kind, sku) => {
    const l = own.get(sku)
    // a return goes against the item's own sales account unless it names one for returns
    const account = l?.[kind] ?? (kind === 'sales_return' ? l?.sales : undefined)
    return account ? { account, item: true } : { purpose: LEDGER_RULES[kind].purpose }
  }
  return {
    costCentres,
    to,
    split: (kind, side, rows, extra = {}) => {
      const by = new Map<string, { at: Pick<PostLine, 'purpose' | 'account' | 'item'>; sum: Decimal }>()
      for (const r of rows) {
        const at = to(kind, r.sku), k = at.account ?? ''
        const cur = by.get(k)
        if (cur) cur.sum = cur.sum.plus(r.value); else by.set(k, { at, sum: r.value })
      }
      return [...by.values()].map(({ at, sum }): PostLine => {
        const flip = sum.isNeg()
        return { ...at, [flip ? (side === 'debit' ? 'credit' : 'debit') : side]: sum.abs(), ...extra }
      })
    },
  }
}

/** The items that post to an account, in words ("LED-12 and 3 more items"); null when none does. */
export async function itemsOnAccount(tx: Tx, companyId: string, code: string): Promise<string | null> {
  const r = (await tx.query<{ sku: string; n: string }>(`SELECT sku, count(*) OVER () AS n FROM item WHERE company_id=$1 AND ledgers <> '{}'::jsonb AND EXISTS (SELECT 1 FROM jsonb_each_text(ledgers) x WHERE x.value=$2) ORDER BY sku LIMIT 1`, [companyId, code])).rows[0]
  return r ? `item ${r.sku}${Number(r.n) > 1 ? ` and ${Number(r.n) - 1} more item${Number(r.n) > 2 ? 's' : ''}` : ''}` : null
}
export const readLedgers = (x: unknown): ItemLedgers => (x && typeof x === 'object' ? x as ItemLedgers : {})

/** May this role choose an item's ledgers? Whoever may set up the chart of accounts. */
export const maySetLedgers = (p: Principal) => can(p, 'finance', 'create')

/** Is the account right for this kind? Says what to choose instead. */
async function checkAccount(tx: Tx, companyId: string, kind: LedgerKind, code: string) {
  const rule = LEDGER_RULES[kind]
  const a = (await tx.query<{ code: string; name: string; type: string; purpose: string | null; bank: boolean; active: boolean; group_id: string | null; item_use: string[] }>(
    'SELECT code, name, type, purpose, bank, active, group_id, item_use FROM account WHERE company_id=$1 AND code=$2 FOR UPDATE', [companyId, code])).rows[0]
  if (!a) throw badRequest(`${rule.label}: account ${code} is not in the chart of accounts.`)
  const nm = `${a.code} ${a.name}`
  if (!a.active) throw badRequest(`${rule.label}: ${nm} is switched off.`)
  if (a.purpose) throw badRequest(`${rule.label}: ${nm} is kept by the system for all items. Choose an account of your own, or leave it empty for the usual account.`)
  if (!rule.types.includes(a.type)) throw badRequest(`${rule.label}: ${nm} is ${/^[AEIOU]/.test(a.type) ? 'an' : 'a'} ${a.type.toLowerCase()} account. Choose an ${rule.types.map(t => t.toLowerCase()).join(' or ')} account.`.replace('an liability', 'a liability'))
  if (a.bank || (await tx.query('SELECT 1 FROM bank_account WHERE company_id=$1 AND account=$2', [companyId, code])).rowCount) throw badRequest(`${rule.label}: ${nm} is a bank or cash account.`)
  // the profit and loss puts it with sales or cost of sales, so it must be filed there
  if (kind === 'sales' || kind === 'sales_return' || kind === 'cogs') {
    const root = (await ledgerRoots(tx, companyId)).of(a.code, a.type, a.group_id)
    const ok = kind === 'cogs' ? ['g-purchase', 'g-direct-exp'] : ['g-sales', 'g-direct-inc']
    if (!ok.includes(root)) throw badRequest(`${rule.label}: ${nm} is not under ${kind === 'cogs' ? 'Purchase Accounts or Direct Expenses' : 'Sales Accounts'}, so the profit and loss would show it in the wrong place. Choose one filed there, or create one with + New.`)
  }
  // a stock account holds stock only, so it always agrees with the stock valuation
  if (kind === 'inventory' && !a.item_use.includes('inventory') && (await tx.query('SELECT 1 FROM journal_line WHERE company_id=$1 AND account=$2 LIMIT 1', [companyId, code])).rowCount)
    throw badRequest(`${rule.label}: ${nm} already has other entries. A stock account holds only stock, so its balance agrees with the stock value. Choose one with no entries, or create one with + New.`)
  if (kind !== 'inventory' && a.item_use.includes('inventory')) throw badRequest(`${rule.label}: ${nm} is a stock account. Choose another account.`)
  if (kind === 'inventory' && a.item_use.some(k => k !== 'inventory')) throw badRequest(`${rule.label}: ${nm} is already used for ${LEDGER_RULES[a.item_use.find(k => k !== 'inventory') as LedgerKind].label.toLowerCase()}. Choose another account.`)
}

/** What of this item is still open on an account that one document fills and another empties: the ledger stays until it is closed. */
async function openOn(tx: Tx, companyId: string, sku: string, kind: 'transit' | 'grni'): Promise<string[]> {
  if (kind === 'transit') return (await tx.query<{ no: string }>(
    `SELECT DISTINCT t.doc_no AS no FROM transfer_line l JOIN transfer t ON t.company_id=l.company_id AND t.id=l.transfer_id
      WHERE l.company_id=$1 AND l.sku=$2 AND l.dispatched_qty - l.received_qty - l.returned_qty - l.written_off_qty > 0
     UNION SELECT o.doc_no FROM purchase_order_line l JOIN purchase_order o ON o.company_id=l.company_id AND o.id=l.po_id WHERE l.company_id=$1 AND l.sku=$2 AND l.transit_qty > 0 ORDER BY 1`, [companyId, sku])).rows.map(r => r.no)
  return (await tx.query<{ no: string }>(
    `SELECT o.doc_no AS no FROM purchase_order_line l JOIN purchase_order o ON o.company_id=l.company_id AND o.id=l.po_id
      WHERE l.company_id=$1 AND l.sku=$2 AND l.received_qty - l.billed_qty + l.transit_qty - l.return_unbilled_qty > 0
     UNION SELECT g.doc_no FROM goods_receipt_line l JOIN goods_receipt g ON g.company_id=l.company_id AND g.id=l.receipt_id
      WHERE l.company_id=$1 AND l.sku=$2 AND l.po_line_no IS NULL
        AND l.qty > COALESCE((SELECT sum(b.qty) FROM goods_receipt_billed b WHERE b.company_id=l.company_id AND b.receipt_id=l.receipt_id AND b.line_no=l.line_no), 0) ORDER BY 1`, [companyId, sku])).rows.map(r => r.no)
}

/** What transfers hold in Goods in Transit at the value it left the store with, of one item or of all: item_cost counts it, the stock accounts do not. */
export async function onTheWay(tx: Tx, companyId: string, sku?: string) {
  return D((await tx.query<{ v: string }>(
    `SELECT COALESCE((SELECT sum(m.value * CASE WHEN m.kind='transfer_out' THEN 1 ELSE -1 END) FROM stock_move m
               WHERE m.company_id=$1 AND ($2::text IS NULL OR m.sku=$2) AND m.doc_type='TRF' AND m.kind IN ('transfer_out','transfer_in')), 0)
          - COALESCE((SELECT sum(l.written_off_value) FROM transfer_line l WHERE l.company_id=$1 AND ($2::text IS NULL OR l.sku=$2)), 0) AS v`, [companyId, sku ?? null])).rows[0]!.v)
}

/**
 * The value of the item's stock moves from its old stock account to its new one, so the old one is not left holding it and the
 * new one does not go below zero when the goods are sold. Goods that left a store on a transfer and were not received are on Goods
 * in Transit, so they stay out of it. Each branch moves its share, by what its stores hold.
 */
async function moveStockValue(tx: Tx, p: Principal, sku: string, from: string | undefined, to: string | undefined) {
  const c = (await tx.query<{ book_value: string }>('SELECT book_value FROM item_cost WHERE company_id=$1 AND sku=$2 FOR UPDATE', [p.companyId, sku])).rows[0]
  const value = r2(D(c?.book_value ?? 0).minus(await onTheWay(tx, p.companyId, sku)))
  if (value.isZero()) return null
  const held = (await tx.query<{ branch: string; qty: string }>(
    `SELECT w.branch_id AS branch, sum(b.on_hand) AS qty FROM stock_balance b JOIN warehouse w ON w.company_id=b.company_id AND w.id=b.wh
      WHERE b.company_id=$1 AND b.sku=$2 GROUP BY w.branch_id HAVING sum(b.on_hand) <> 0 ORDER BY abs(sum(b.on_hand)), w.branch_id`, [p.companyId, sku])).rows
  const all = held.reduce((s, h) => s.plus(h.qty), D(0))
  const rows = !held.length || all.isZero()
    ? [{ branch: held[0]?.branch ?? (await tx.query<{ id: string }>('SELECT id FROM branch WHERE company_id=$1 AND active ORDER BY id LIMIT 1', [p.companyId])).rows[0]!.id, qty: '1' }] : held
  const sum = !held.length || all.isZero() ? D(1) : all
  let left = value
  const lines: PostLine[] = []
  for (const [i, h] of rows.entries()) {
    const v = i === rows.length - 1 ? left : r2(value.mul(h.qty).div(sum))
    left = left.minus(v)
    if (v.isZero()) continue
    const a = (code: string | undefined): PostLine => ({ ...(code ? { account: code, item: true } : { purpose: 'inventory' }), branchId: h.branch })
    lines.push({ ...a(to), [v.gt(0) ? 'debit' : 'credit']: v.abs() }, { ...a(from), [v.gt(0) ? 'credit' : 'debit']: v.abs() })
  }
  return postJournal(tx, { companyId: p.companyId, userId: p.userId, date: today(), branchId: rows[rows.length - 1]!.branch, sourceType: 'item_ledger_change', sourceId: sku,
    narration: `${sku}: stock value moved to its new stock account`, lines })
}

/**
 * Set an item's own ledgers. `want` holds the kinds to change: an account code, or empty to go back to the usual account; a
 * kind left out stays as it is. Entries already posted stay where they are; later ones go to the new account.
 */
export async function setItemLedgers(tx: Tx, p: Principal, sku: string, want: Partial<Record<LedgerKind, string | null>> | undefined, o: { approved?: boolean } = {}) {
  if (!want) return null
  const it = (await tx.query<{ kind: string; ledgers: ItemLedgers }>('SELECT kind, ledgers FROM item WHERE company_id=$1 AND sku=$2 FOR UPDATE', [p.companyId, sku])).rows[0]!
  const before = readLedgers(it.ledgers), next: ItemLedgers = { ...before }
  const changed = LEDGER_KINDS.filter(k => k in want && (want[k] || undefined) !== before[k])
  if (!changed.length) return null
  if (!o.approved && !maySetLedgers(p)) throw forbidden('Only the Owner and Finance choose the ledger accounts of an item.')
  let moved: { docNo: string } | null = null
  for (const k of changed) {
    const code = want[k] || undefined
    if (code && it.kind !== 'stock' && LEDGER_RULES[k].stock) throw badRequest(`${sku} is not a stock item, so it has no ${LEDGER_RULES[k].label.toLowerCase()} account.`)
    if (code) await checkAccount(tx, p.companyId, k, code)
    if (k === 'transit' || k === 'grni') {
      const open = await openOn(tx, p.companyId, sku, k)
      if (open.length) throw conflict(`${sku} still has ${k === 'transit' ? 'goods on the way' : 'goods received and not billed'} on ${open.slice(0, 5).join(', ')}${open.length > 5 ? ` and ${open.length - 5} more` : ''}. ${k === 'transit' ? 'Receive them' : 'Enter the bill'} first, then change the account.`)
    }
    if (code) next[k] = code; else delete next[k]
    if (code) await tx.query(`UPDATE account SET item_use = array_append(item_use, $3) WHERE company_id=$1 AND code=$2 AND NOT ($3 = ANY(item_use))`, [p.companyId, code, k])
    if (k === 'inventory') moved = await moveStockValue(tx, p, sku, before.inventory, code)
    await tx.query('INSERT INTO item_ledger_change (company_id, sku, kind, from_account, to_account, changed_by) VALUES ($1,$2,$3,$4,$5,$6)', [p.companyId, sku, k, before[k] ?? null, code ?? null, p.userId])
  }
  await tx.query('UPDATE item SET ledgers=$3 WHERE company_id=$1 AND sku=$2', [p.companyId, sku, JSON.stringify(next)])
  return { before, after: next, moved: moved?.docNo ?? null }
}

/* ---- deleting or amending a document posted before an item's ledger changed ---- */

/** The stock, transit and received-not-billed accounts of these items that changed after the first of these entries was posted. */
export async function changedSince(tx: Tx, companyId: string, journalIds: string[], skus: string[]) {
  if (!journalIds.length || !skus.length) return []
  return (await tx.query<{ sku: string; kind: LedgerKind; from_account: string | null; to_account: string | null }>(
    `SELECT c.sku, c.kind, c.from_account, c.to_account FROM item_ledger_change c
      WHERE c.company_id=$1 AND c.sku = ANY($2) AND c.kind IN ('inventory','transit','grni')
        AND c.changed_at > (SELECT min(j.posted_at) FROM journal j WHERE j.company_id=$1 AND j.id = ANY($3)) ORDER BY c.id`, [companyId, skus, journalIds])).rows
}
/** Net of these entries on a purpose's accounts (the usual one and the items' own), by account and branch: debit less credit. */
export async function netOn(tx: Tx, companyId: string, journalIds: string[], kind: LedgerKind) {
  return (await tx.query<{ account: string; branch: string; net: string }>(
    `SELECT l.account, l.branch_id AS branch, sum(l.debit - l.credit) AS net FROM journal_line l JOIN account a ON a.company_id=l.company_id AND a.code=l.account
      WHERE l.company_id=$1 AND l.journal_id = ANY($2) AND (a.purpose=$3 OR $4 = ANY(a.item_use)) GROUP BY 1, 2 HAVING sum(l.debit - l.credit) <> 0 ORDER BY 1, 2`,
    [companyId, journalIds, LEDGER_RULES[kind].purpose, kind])).rows
}
/**
 * The deleted entries took their value off the account the item had then, while its stock is now on another: the difference is
 * moved between the two. `delta`: how much each item's book value changed in the deletion.
 */
export async function evenStockAccounts(tx: Tx, p: Principal, deletionNo: string, journalIds: string[], delta: Map<string, Decimal>) {
  const now = await itemPosting(tx, p.companyId, [...delta.keys()])
  const usual = (await tx.query<{ code: string }>(`SELECT code FROM account WHERE company_id=$1 AND purpose='inventory'`, [p.companyId])).rows[0]!.code
  // what each stock account should change by (its items' value) less what taking the entries away does change
  const gap = new Map<string, Decimal>()
  const add = (acc: string, v: Decimal) => gap.set(acc, (gap.get(acc) ?? D(0)).plus(v))
  for (const [sku, v] of delta) add(now.to('inventory', sku).account ?? usual, v)
  const posted = await netOn(tx, p.companyId, journalIds, 'inventory')
  for (const r of posted) add(r.account, D(r.net))
  const off = [...gap].filter(([, v]) => !r2(v).isZero())
  if (!off.length || !off.reduce((s, [, v]) => s.plus(v), D(0)).isZero()) return null
  const branch = [...posted].sort((a, b) => D(b.net).abs().cmp(D(a.net).abs()))[0]!.branch
  return postJournal(tx, { companyId: p.companyId, userId: p.userId, date: today(), branchId: branch, sourceType: 'item_ledger_change', sourceId: deletionNo,
    narration: `${deletionNo}: stock value moved to the stock account the items use now`,
    lines: off.map(([account, v]): PostLine => ({ account, item: true, [v.gt(0) ? 'debit' : 'credit']: v.abs() })) })
}

