/* What a Tally company would bring in, as the server planned it: shared by From Tally (a file) and Live from Tally (the connector),
   so both show the same figures the same way before anything is posted. */
import { useState } from 'react'
import { useApp } from '../lib/store'
import type { CheckedRow, ImportKind } from '../lib/dataimport'
import { tallyNote } from '../lib/tallyNotes'
import { t as tx, tf } from '../lib/i18n'
import { fmtAED, fmtDate, fmtNum } from '../lib/util'
import { Badge } from './ui'
import { MasterSelect } from './MasterSelect'
import { RowsTable } from './ImportRows'

const PART_LABEL: Record<ImportKind, string> = { accounts: 'Ledgers → chart of accounts', customers: 'Sundry Debtors → customers', suppliers: 'Sundry Creditors → suppliers', items: 'Stock items → items', 'opening-stock': 'Opening stock by godown and batch', 'ledger-balances': 'Ledger opening balances', employees: 'Employees', units: 'Units → units of measure' }
/** What the server says a Tally file would bring in (server/src/routes/imports.ts). */
export interface TallyPlan {
  tallyCompany: string; errors: string[]; warnings: string[]; branchId: string | null; balancesIn: string | null
  newGroups: { name: string }[]; newAccounts: { name: string; type: string; group: string }[]; balances: { name: string; debit: string; credit: string }[]
  customers: { name: string; existing: string | null; bills: { ref: string; date: string; amount: string }[]; advance: string }[]; suppliers: TallyPlan['customers']
  items: { name: string; existing: string | null; uom: string; packs: { uom: string; factor: number }[]; category: string; cost: string; price: string; lots: { godown: string; batch: string; qty: number; value: number }[] }[]
  units: { tally: string; uom: string; create: boolean }[]
  totals: { stockValue: string; receivables: string; payables: string; customerAdvances: string; supplierAdvances: string; ledgerDebits: string; ledgerCredits: string; difference: string }
}
export type Part = { kind: ImportKind; rows: CheckedRow[] }
const num = (s: string) => Number(s)
/** The one note that belongs under the balance table, not in the list of notes. */
export const isDifference = (w: string) => w.startsWith("Tally's own debits and credits differ")

/** The server's plan as the rows of each part: new ones are added, ones already here are kept as they are. */
export function planParts(p: TallyPlan): Part[] {
  const row = (line: number, label: string, isNew: boolean, notes: string[]): CheckedRow => ({ line, values: {}, status: isNew ? 'new' : 'skip', label, errors: [], notes: isNew ? notes : [tx('Already here: kept as it is.'), ...notes] })
  const party = (list: TallyPlan['customers']) => list.map((c, i) => row(i + 1, c.name, !c.existing, [...c.bills.map(b => `${b.ref} · ${fmtDate(b.date)} · ${fmtAED(num(b.amount))}`), ...(num(c.advance) ? [`${tx('Advance')} ${fmtAED(num(c.advance))}`] : [])]))
  const lots = p.items.flatMap(it => it.lots.map(l => ({ it, l })))
  const parts: Part[] = [
    { kind: 'accounts', rows: p.newAccounts.map((a, i) => row(i + 1, a.name, true, [`${tx(a.type)} · ${tx(a.group)}`])) },
    { kind: 'customers', rows: party(p.customers) }, { kind: 'suppliers', rows: party(p.suppliers) },
    { kind: 'units', rows: p.units.map((u, i) => row(i + 1, u.tally === u.uom ? u.uom : `${u.tally} → ${u.uom}`, u.create, [])) },
    { kind: 'items', rows: p.items.map((x, i) => row(i + 1, x.name, !x.existing, [[x.category, x.uom, ...x.packs.map(k => `1 ${k.uom} = ${k.factor} ${x.uom}`), `${tx('Cost')} ${x.cost}`, `${tx('Price')} ${x.price}`].filter(Boolean).join(' · ')])) },
    { kind: 'opening-stock', rows: lots.map(({ it, l }, i) => row(i + 1, it.name, true, [`${l.qty} ${it.uom} · ${l.godown}${l.batch ? ` · ${l.batch}` : ''} · ${fmtAED(l.value)}`])) },
    { kind: 'ledger-balances', rows: p.balances.map((b, i) => row(i + 1, b.name, true, [num(b.debit) ? `${tx('Debit')} ${fmtAED(num(b.debit))}` : `${tx('Credit')} ${fmtAED(num(b.credit))}`])) },
  ]
  return parts.filter(x => x.rows.length)
}

/** What will be posted, as a small trial balance to hold against Tally's. */
export function BalanceCheck({ plan }: { plan: TallyPlan }) {
  const k = plan.totals
  const rows: [string, number, number][] = [
    ['Stock', num(k.stockValue), 0], ['Customers owe you', num(k.receivables), 0], ['Advances paid to suppliers', num(k.supplierAdvances), 0],
    ['Bank, cash and other ledgers', num(k.ledgerDebits), num(k.ledgerCredits)], ['You owe suppliers', 0, num(k.payables)], ['Advances from customers', 0, num(k.customerAdvances)],
  ]
  const shown = rows.filter(r => r[1] || r[2]), dr = shown.reduce((s, r) => s + r[1], 0), cr = shown.reduce((s, r) => s + r[2], 0), diff = num(k.difference)
  const cell = (n: number) => <td className="num">{n ? fmtNum(n) : ''}</td>
  const why = plan.warnings.find(isDifference)
  return <div className="tally-tb" data-testid="tally-totals"><table className="dt compact-table"><thead><tr><th>{tx('Opening balances (AED)')}</th><th className="num">{tx('Debit')}</th><th className="num">{tx('Credit')}</th></tr></thead>
    <tbody>{shown.map(r => <tr key={r[0]}><td>{tx(r[0])}</td>{cell(r[1])}{cell(r[2])}</tr>)}</tbody>
    <tfoot><tr><td><b>{tx('Total')}</b> {diff ? <Badge tone="amber">{tf('Differs by {amt}', { amt: fmtAED(Math.abs(diff)) })}</Badge> : <Badge tone="green">{tx('Agrees')}</Badge>}</td><td className="num"><b>{fmtNum(dr)}</b></td><td className="num"><b>{fmtNum(cr)}</b></td></tr></tfoot></table>
    {why && <p className="small muted" data-testid="tally-why">{tallyNote(why)}</p>}</div>
}

/** The warehouse each Tally godown's stock goes to. */
export function GodownMap({ godowns, map, onChange }: { godowns: string[]; map: Record<string, string>; onChange: (godown: string, wh: string) => void }) {
  const { data } = useApp()
  return <div className="tally-godowns" data-testid="tally-godowns"><b className="small">{tx('Where does the stock of each Tally godown go?')}</b>
        {godowns.map(g => <label key={g}><span>{g}</span><MasterSelect kind="warehouse" newOnServer noOpen value={map[g] ?? ''} onChange={v => onChange(g, v)} aria-label={tf('Warehouse for {name}', { name: g })} testid={`tally-godown-${g}`}>{data.warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></label>)}</div>
}

/** Problems, the balances to hold against Tally's, notes, and every part with its rows. */
export function PlanBody({ plan, parts, errs, warns, balances }: { plan: TallyPlan | null; parts: Part[] | null; errs: string[]; warns: string[]; balances: boolean }) {
  const [open, setOpen] = useState('')
  return <>
      {errs.length > 0 && <div className="callout warn tally-err" data-testid="tally-error"><b>{tx('Fix this first')}</b><ul>{errs.map(e => <li key={e}>{tallyNote(e)}</li>)}</ul></div>}
      {plan && balances && !plan.balancesIn && <BalanceCheck plan={plan} />}
      {warns.length > 0 && <details className="callout tally-notes" open={warns.length <= 4} data-testid="tally-notes"><summary><b>{tf('Good to know ({n})', { n: warns.length })}</b></summary><ul>{warns.map(w => <li key={w} data-testid="tally-warning">{tallyNote(w)}</li>)}</ul></details>}
      {parts && <>
        <p className="small muted tally-tap">{tx('Click a line to see what is in it.')}</p>
        <div className="imp-parts" data-testid="tally-parts">{parts.map(c => {
          const bills = plan && (c.kind === 'customers' ? plan.customers : c.kind === 'suppliers' ? plan.suppliers : []).reduce((s, x) => s + x.bills.length, 0)
          const n = (s: CheckedRow['status']) => c.rows.filter(r => r.status === s).length, id = c.kind
          return <div key={id} className="imp-part card">
            <button className="imp-part-head" onClick={() => setOpen(x => (x === id ? '' : id))} aria-expanded={open === id} data-testid={`tally-part-${id}`}>
              <b>{tx(PART_LABEL[id])}</b><span>{n('new') > 0 && <Badge tone="green">{tf('{n} new', { n: n('new') })}</Badge>} {!!bills && <Badge tone="green">{bills === 1 ? tx('1 open bill') : tf('{n} open bills', { n: bills })}</Badge>} {n('update') > 0 && <Badge tone="blue">{tf('{n} to update', { n: n('update') })}</Badge>} {n('skip') > 0 && <Badge>{tf('{n} already here', { n: n('skip') })}</Badge>} {n('error') > 0 && <Badge tone="red">{tf('{n} with errors', { n: n('error') })}</Badge>}</span>
            </button>
            {(open === id || n('error') > 0) && <RowsTable rows={open === id ? c.rows : c.rows.filter(r => r.status === 'error')} testid={`tally-rows-${id}`} />}
          </div>
        })}</div></>}
  </>
}
