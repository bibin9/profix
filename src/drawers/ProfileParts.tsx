/* What the customer, supplier and item pages share: the Transactions list with its filter and pages, the grouped details,
 * and Print and Export of the whole page. */
import { useState } from 'react'
import { Printer } from 'lucide-react'
import { useApp, type DrawerSpec } from '../lib/store'
import { Section, StatusBadge, Iso } from '../components/ui'
import { Btn } from './common'
import { Pager } from '../components/Pager'
import { ExportButton } from '../components/ExportMenu'
import { rowsReport } from '../lib/share'
import { rowKey } from '../lib/party360'
import { printHtml } from '../lib/printDoc'
import { t as tx } from '../lib/i18n'
import { cx, downloadText, fmtAED, fmtDate, fmtQty, today } from '../lib/util'

export interface TxRow { date: string; kind: string; no: string; /** items: the order or bill the movement came from */ ref?: string; party?: string; due?: string; amount?: number; qty?: number; balance?: number; status?: string; open: DrawerSpec }
/** One detail: its name, its value, and the document it opens when it names one. */
export type Fact = [name: string, value: string, open?: DrawerSpec]
/** A group of details under one heading, the empty ones already left out or shown as "Not set". */
export type FactGroup = [title: string, facts: Fact[]]

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
/** The facts that have a value. */
export const filled = (facts: [string, string | undefined | null | false, DrawerSpec?][]): Fact[] => facts.filter((f): f is Fact => !!f[1])

const LAST: Record<string, string> = { Quotation: 'Last quotation', 'Sales order': 'Last sales order', Invoice: 'Last invoice', Receipt: 'Last receipt', 'Purchase order': 'Last purchase order', Bill: 'Last bill', Payment: 'Last payment' }
/** The newest document of each kind, with its date and amount, and since when there is business with them. `rows` come newest first. */
export const latestFacts = (kinds: string[], rows: TxRow[]): FactGroup => ['Latest activity', filled([
  ...kinds.map((k): [string, string | undefined, DrawerSpec?] => { const r = rows.find(x => x.kind === k); return [LAST[k]!, r && [r.no, fmtDate(r.date), r.amount != null && fmtAED(r.amount)].filter(Boolean).join(' · '), r?.open] }),
  ['First transaction', rows.length > 0 && fmtDate(rows.at(-1)!.date)],
])]

/** Details that the checks look up by name. */
const FACT_ID: Record<string, string> = { 'Allowed currencies': 'party-allowed-view' }

export function FactGroups({ groups, testid }: { groups: FactGroup[]; testid?: string }) {
  const { openDrawer } = useApp()
  return <div className="fact-groups" data-testid={testid}>{groups.filter(([, facts]) => facts.length).map(([title, facts]) => <div key={title} className="fact-group">
    <h4>{tx(title)}</h4>
    <dl className="profile-facts">{facts.map(([k, v, open]) => <div key={k}><dt>{tx(k)}</dt><dd data-testid={FACT_ID[k]}>{open ? <button className="link" onClick={() => openDrawer(open)}><Iso>{v}</Iso></button> : <Iso>{tx(v)}</Iso>}</dd></div>)}</dl>
  </div>)}</div>
}

/** The rows newest first, what the filter leaves of them, and how to narrow them to the documents behind a figure. */
export function useTransactions(all: TxRow[]) {
  const [filter, setFilter] = useState<string>('All')
  // round 3: the 360 view narrows the Transactions list to the documents behind a figure (open documents, an age band, a month)
  const [only, setOnly] = useState<{ label: string; keys: Set<string> } | null>(null)
  const [pg, setPg] = useState(0)
  const [pgSize, setPgSize] = useState(25)
  const rows = [...all].sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no))
  const shown = only ? rows.filter(r => only.keys.has(rowKey(r.kind, r.no))) : rows.filter(r => filter === 'All' || r.kind === filter)
  const showOnly = (label: string, keys: Set<string>) => { setOnly({ label, keys }); setPg(0); requestAnimationFrame(() => document.getElementById('profile-tx')?.scrollIntoView({ behavior: 'smooth', block: 'start' })) }
  return { rows, shown, showOnly, filter, setFilter, only, setOnly, pg, setPg, pgSize, setPgSize }
}
type Tx = ReturnType<typeof useTransactions>

export function TxFilter({ of: x }: { of: Tx }) {
  const { rows, only, setOnly, filter, setFilter, setPg } = x
  const kinds = ['All', ...new Set(rows.map(r => r.kind))]
  return <select className="profile-filter" value={only ? `\u0001${only.label}` : filter} onChange={e => { setOnly(null); if (!e.target.value.startsWith('\u0001')) setFilter(e.target.value); setPg(0) }} aria-label="Show" data-testid="profile-filter">{kinds.map(k => <option key={k} value={k}>{tx(k)}</option>)}{only && <option value={`\u0001${only.label}`}>{only.label}</option>}</select>
}

export function TxTable({ of: x, item }: { of: Tx; item?: boolean }) {
  const { openDrawer } = useApp()
  const { shown, pg, setPg, pgSize, setPgSize } = x
  // pages of 25, like every other grid; Print and PDF take every matching row
  const pageRows = shown.slice(pg * pgSize, pg * pgSize + (pgSize || shown.length))
  return <>
    <div className="dt-scroll"><table className="dt dt-stack" id="profile-tx" data-testid="profile-tx"><thead><tr><th>{tx('Date')}</th><th>{tx('Type')}</th><th>{tx('Document')}</th>{item ? <><th>{tx('Warehouse')}</th><th className="num">{tx('Qty')}</th></> : <><th>{tx('Due')}</th><th className="num">{tx('Amount')}</th><th className="num">{tx('Balance')}</th><th>{tx('Status')}</th></>}</tr></thead>
      <tbody>{pageRows.length ? pageRows.map((r, i) => <tr key={r.no + r.kind + i} className="clickable" onClick={() => openDrawer(r.open)}>
        <td>{fmtDate(r.date)}</td><td>{tx(r.kind)}</td><td><span className="link">{r.no}</span>{r.ref && r.ref !== r.no ? <span className="muted small"> {r.ref}</span> : null}</td>
        {item ? <><td>{r.party}</td><td className={cx('num', (r.qty ?? 0) < 0 ? 'neg' : 'pos')}>{(r.qty ?? 0) > 0 ? '+' : ''}{fmtQty(r.qty ?? 0)}</td></>
          : <><td>{r.due ? fmtDate(r.due) : ''}</td><td className="num">{r.amount != null ? fmtAED(r.amount) : ''}</td><td className="num">{r.balance != null ? fmtAED(r.balance) : ''}</td><td>{r.status ? <StatusBadge status={r.status} /> : null}</td></>}
      </tr>) : <tr><td colSpan={item ? 5 : 7} className="empty-cell">{tx('No transactions yet.')}</td></tr>}</tbody></table></div>
    {shown.length > 25 && <Pager total={shown.length} size={pgSize} page={pg} setSize={n => { setPgSize(n); setPg(0) }} setPage={setPg} label="Transactions" />}
  </>
}

/** The Transactions card of a customer or supplier. */
export function Transactions({ of }: { of: Tx }) {
  return <Section title={`${tx('Transactions')} (${of.rows.length})`} actions={<TxFilter of={of} />}><TxTable of={of} /></Section>
}

/** Print, and Export as Excel, PDF, CSV or HTML: the whole page with every matching row, not only the page of 25 on screen. */
export function PageOutput({ title, sub, tiles, groups, rows, item }: { title: string; sub: string; tiles: [string, string, string?][]; groups: FactGroup[]; rows: TxRow[]; item?: boolean }) {
  const { idx, toast } = useApp()
  const company = idx.data.company.legalName ?? idx.data.company.name
  const heads = item ? ['Date', 'Type', 'Document', 'Warehouse', 'Qty'] : ['Date', 'Type', 'Document', 'Due', 'Amount', 'Balance', 'Status']
  const cells = (r: TxRow) => item ? [fmtDate(r.date), r.kind, r.no, r.party ?? '', fmtQty(r.qty ?? 0)]
    : [fmtDate(r.date), r.kind, r.no, r.due ? fmtDate(r.due) : '', r.amount != null ? fmtAED(r.amount) : '', r.balance != null ? fmtAED(r.balance) : '', r.status ?? '']
  const right = (i: number) => (item ? i === 4 : i === 4 || i === 5) ? ' class="n"' : ''
  const sheet = () => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>body{font:12px/1.45 system-ui,sans-serif;color:#1e293b;margin:28px}h1{font-size:20px;margin:0}h2{font-size:13px;margin:0 0 4px}
    .sub{color:#64748b;margin:2px 0 14px}.tiles{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px}.tiles div{border:1px solid #cbd5e1;border-radius:8px;padding:8px 12px}.tiles span{display:block;color:#64748b;font-size:11px}
    .groups{columns:2;column-gap:28px;margin-bottom:8px}.groups section{break-inside:avoid;margin-bottom:12px}
    dl{display:grid;grid-template-columns:140px 1fr;gap:4px 12px;margin:0}dt{color:#64748b}dd{margin:0;overflow-wrap:anywhere}table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid #e2e8f0;padding:5px 6px;text-align:left}td.n,th.n{text-align:right}</style></head><body>
    <div style="color:#64748b">${esc(company)}</div><h1>${esc(title)}</h1><div class="sub">${esc(sub)}</div>
    <div class="tiles">${tiles.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>
    <div class="groups">${groups.filter(g => g[1].length).map(([h, facts]) => `<section><h2>${esc(h)}</h2><dl>${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl></section>`).join('')}</div>
    <table><thead><tr>${heads.map((h, i) => `<th${right(i)}>${h}</th>`).join('')}</tr></thead><tbody>
    ${rows.map(r => `<tr>${cells(r).map((c, i) => `<td${right(i)}>${esc(c)}</td>`).join('')}</tr>`).join('')}
    </tbody></table><p style="color:#64748b;margin-top:14px">Printed ${esc(fmtDate(today()))} · PROfix</p></body></html>`
  const print = () => printHtml(sheet(), 'profile')
  const pdf = () => { toast('info', 'Choose "Save as PDF" as the printer to save this profile as a PDF.'); setTimeout(print, 150) }
  // Export takes every matching row, like Print: the page itself as HTML, the transactions as Excel or CSV
  const fileName = title.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '')
  const html = () => { downloadText(`${fileName}-${today()}.html`, sheet(), 'text/html;charset=utf-8'); toast('ok', `Exported ${fileName}-${today()}.html.`) }
  const report = () => rowsReport(title, sub, company, [heads, ...rows.map(cells)])
  return <>
    <Btn icon={<Printer size={16} />} onClick={print} data-testid="profile-print">Print</Btn>
    <ExportButton own={{ pdf, html }} read={report} testid="profile-export" />
  </>
}
