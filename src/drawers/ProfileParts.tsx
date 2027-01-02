/* What the customer, supplier and item pages share: the Transactions list with its filter and pages, the grouped details,
 * and Print and Export of the whole page. */
import { DocWhatsApp } from '../components/WhatsApp'
import { tAttr } from '../lib/i18n'
import { useState } from 'react'
import './txSearch.css'
import { Printer, Search, X } from 'lucide-react'
import { useApp, type DrawerSpec } from '../lib/store'
import { Section, StatusBadge, Iso } from '../components/ui'
import { Btn } from './common'
import { Pager } from '../components/Pager'
import { DateSlicer } from '../components/DateSlicer'
import { DATE_PRESETS, type DatePreset } from '../components/dateRange'
import { NO_QUERY, queryRange, searchTx, statusWords, type PickBy, type TxQuery } from '../lib/txSearch'
import { ExportButton } from '../components/ExportMenu'
import { rowsReport } from '../lib/share'
import { rowKey } from '../lib/party360'
import { printHtml } from '../lib/printDoc'
import { isRich, richHtml } from '../lib/richText'
import { RichView } from '../components/RichText'
import { docColour, headCss, letterfoot, letterhead } from '../lib/letterhead'
import { t as tx, tf } from '../lib/i18n'
import { cx, downloadText, fmtAED, fmtDate, fmtQty, today } from '../lib/util'

export interface TxRow { date: string; kind: string; no: string; /** items: the order or bill the movement came from */ ref?: string; party?: string; due?: string; amount?: number; qty?: number; balance?: number; status?: string; /** what the search also finds it by, though the list has no column for it: references and items */ find?: () => string[]; open: DrawerSpec }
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
/** Kept with bold words and lists (lib/richText), so it is drawn that way. */
const RICH = 'Description'
const FACT_ID: Record<string, string> = { 'Allowed currencies': 'party-allowed-view' }

export function FactGroups({ groups, testid }: { groups: FactGroup[]; testid?: string }) {
  const { openDrawer } = useApp()
  return <div className="fact-groups" data-testid={testid}>{groups.filter(([, facts]) => facts.length).map(([title, facts]) => <div key={title} className="fact-group">
    <h4>{tx(title)}</h4>
    <dl className="profile-facts">{facts.map(([k, v, open]) => <div key={k}><dt>{tx(k)}</dt><dd data-testid={FACT_ID[k]}>{open ? <button className="link" onClick={() => openDrawer(open)}><Iso>{v}</Iso></button> : k === RICH ? <RichView text={v} /> : <Iso>{tx(v)}</Iso>}</dd></div>)}</dl>
  </div>)}</div>
}

/** The rows newest first, what the filter leaves of them, and how to narrow them to the documents behind a figure. */
export function useTransactions(all: TxRow[], by: PickBy = 'status') {
  const [filter, setFilter] = useState<string>('All')
  // round 3: the 360 view narrows the Transactions list to the documents behind a figure (open documents, an age band, a month)
  const [only, setOnly] = useState<{ label: string; keys: Set<string> } | null>(null)
  const [pg, setPg] = useState(0)
  const [pgSize, setPgSize] = useState(25)
  // 26 Dec (client): search, dates and status over the list, on top of its type
  const [query, setQuery] = useState<TxQuery>(NO_QUERY)
  const rows = [...all].sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no))
  const ofKind = only ? rows.filter(r => only.keys.has(rowKey(r.kind, r.no))) : rows.filter(r => filter === 'All' || r.kind === filter)
  const asked = { ...query, pick: ofKind.some(r => r[by] === query.pick) ? query.pick : '' }
  const { rows: shown, why } = searchTx(ofKind, asked, by)
  const ask = (x: Partial<TxQuery>) => { setQuery(o => ({ ...o, ...x })); setPg(0) }
  const clear = () => { setQuery(NO_QUERY); setFilter('All'); setOnly(null); setPg(0) }
  const range = queryRange(asked)
  /** The search in words, for the printed and exported list; empty when it holds everything. */
  const note = [only?.label ?? (filter === 'All' ? '' : tx(filter)), range && (asked.preset === 'Custom' ? [asked.from && `${tx('From')} ${fmtDate(range.from)}`, asked.to && `${tx('To')} ${fmtDate(range.to)}`].filter(Boolean).join(' ') : `${tx(asked.preset)} (${fmtDate(range.from)} – ${fmtDate(range.to)})`), asked.pick && pickWords(by, asked.pick), asked.q.trim() && `"${asked.q.trim()}"`].filter(Boolean).join(' · ')
  // a figure opens every document behind it, whatever was searched before
  const showOnly = (label: string, keys: Set<string>) => { setQuery(NO_QUERY); setOnly({ label, keys }); setPg(0); requestAnimationFrame(() => { const list = document.getElementById('profile-tx'); (list?.closest('[data-seg]') ?? list)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }) }
  return { rows, by, ofKind, shown, why, query: asked, ask, clear, note, showOnly, filter, setFilter, only, setOnly, pg, setPg, pgSize, setPgSize }
}
const pickWords = (by: PickBy, v: string) => by === 'status' ? statusWords(v) : v
type Tx = ReturnType<typeof useTransactions>

export function TxFilter({ of: x }: { of: Tx }) {
  const { rows, only, setOnly, filter, setFilter, setPg } = x
  const kinds = ['All', ...new Set(rows.map(r => r.kind))]
  return <select className="profile-filter" value={only ? `\u0001${only.label}` : filter} onChange={e => { setOnly(null); if (!e.target.value.startsWith('\u0001')) setFilter(e.target.value); setPg(0) }} aria-label={tAttr('Show')} data-testid="profile-filter">{kinds.map(k => <option key={k} value={k}>{tx(k)}</option>)}{only && <option value={`\u0001${only.label}`}>{only.label}</option>}</select>
}

/** Search, dates and status in one quiet line over the list; the date boxes and slider come only with Custom, and the count
 *  with Clear only while something is narrowed. */
export function TxSearch({ of: x, hint = 'Number, item, reference or amount' }: { of: Tx; hint?: string }) {
  const { rows, by, ofKind, shown, query: q, ask, clear, note } = x
  const picks = [...new Set(ofKind.flatMap(r => r[by] ? [r[by]] : []))]
  // the slider spans this list's own dates; the rows come newest first
  if (!rows.length) return null
  return <div className="tx-find" role="search" aria-label={tx('Search transactions')} data-testid="tx-find">
    <div className="tx-find-row">
      <label className="list-search"><Search size={15} aria-hidden /><input type="search" value={q.q} onChange={e => ask({ q: e.target.value })} placeholder={tx(hint)} aria-label={tx('Search transactions')} data-testid="tx-search" /></label>
      <select value={q.preset} onChange={e => ask({ preset: e.target.value as DatePreset })} aria-label={tx('Date range')} data-testid="tx-date">{DATE_PRESETS.map(p => <option key={p} value={p}>{tx(p)}</option>)}</select>
      <select value={q.pick} onChange={e => ask({ pick: e.target.value })} aria-label={tx(by === 'status' ? 'Status' : 'Warehouse')} data-testid={by === 'status' ? 'tx-status' : 'tx-warehouse'}><option value="">{tx(by === 'status' ? 'All statuses' : 'All warehouses')}</option>{picks.map(s => <option key={s} value={s}>{pickWords(by, s)}</option>)}</select>
    </div>
    {q.preset === 'Custom' && <div className="tx-find-dates">
      <label className="tf"><span>{tx('From')}</span><input type="date" value={q.from} onChange={e => ask({ from: e.target.value })} data-testid="tx-from" /></label>
      <label className="tf"><span>{tx('To')}</span><input type="date" value={q.to} onChange={e => ask({ to: e.target.value })} data-testid="tx-to" /></label>
      <DateSlicer from={q.from} to={q.to} onChange={(from, to) => ask({ from, to })} min={rows.at(-1)!.date} max={rows[0]!.date} testid="tx-slicer" />
    </div>}
    {note && <p className="tx-find-count" role="status"><span data-testid="tx-count">{tf('{n} of {total}', { n: shown.length, total: rows.length })}</span><button type="button" className="link" onClick={clear} data-testid="tx-clear"><X size={13} aria-hidden /> {tx('Clear filters')}</button></p>}
  </div>
}

/** The page on screen: 25 at a time, like every other grid; Print and PDF take every matching row. */
export const pageOf = ({ shown, pg, pgSize }: Tx) => shown.slice(pg * pgSize, pg * pgSize + (pgSize || shown.length))
export const noneWords = (x: Tx, none: string) => tx(x.rows.length ? 'Nothing matches. Try fewer words or other dates.' : none)
export function TxPager({ of: { shown, pg, setPg, pgSize, setPgSize } }: { of: Tx }) {
  return shown.length > 25 ? <Pager total={shown.length} size={pgSize} page={pg} setSize={n => { setPgSize(n); setPg(0) }} setPage={setPg} label="Transactions" /> : null
}

export function TxTable({ of: x, item }: { of: Tx; item?: boolean }) {
  const { openDrawer } = useApp()
  const { why } = x
  return <>
    <div className="dt-scroll"><table className="dt dt-stack" id="profile-tx" data-testid="profile-tx"><thead><tr><th>{tx('Date')}</th><th>{tx('Type')}</th><th>{tx('Document')}</th>{item ? <><th>{tx('Warehouse')}</th><th className="num">{tx('Qty')}</th></> : <><th>{tx('Due')}</th><th className="num">{tx('Amount')}</th><th className="num">{tx('Balance')}</th><th>{tx('Status')}</th></>}</tr></thead>
      <tbody>{pageOf(x).length ? pageOf(x).map((r, i) => <tr key={r.no + r.kind + i} className="clickable" onClick={() => openDrawer(r.open)}>
        <td>{fmtDate(r.date)}</td><td>{tx(r.kind)}</td><td><span className="link">{r.no}</span>{r.ref && r.ref !== r.no ? <span className="muted small"> {r.ref}</span> : null}{why.has(r) && <span className="tx-why muted small" data-testid="tx-why"><Iso>{why.get(r)}</Iso></span>}</td>
        {item ? <><td className="nm-cell">{r.party}</td><td className={cx('num', (r.qty ?? 0) < 0 ? 'neg' : 'pos')}>{(r.qty ?? 0) > 0 ? '+' : ''}{fmtQty(r.qty ?? 0)}</td></>
          : <><td>{r.due ? fmtDate(r.due) : ''}</td><td className="num">{r.amount != null ? fmtAED(r.amount) : ''}</td><td className="num">{r.balance != null ? fmtAED(r.balance) : ''}</td><td>{r.status ? <StatusBadge status={r.status} /> : null}</td></>}
      </tr>) : <tr><td colSpan={item ? 5 : 7} className="empty-cell">{noneWords(x, 'No transactions yet.')}</td></tr>}</tbody></table></div>
    <TxPager of={x} />
  </>
}

/** The Transactions card of a customer or supplier. */
export function Transactions({ of }: { of: Tx }) {
  return <Section title={`${tx('Transactions')} (${of.rows.length})`} actions={<TxFilter of={of} />}><TxSearch of={of} /><TxTable of={of} /></Section>
}

/** Print, and Export as Excel, PDF, CSV or HTML: the whole page with every matching row, not only the page of 25 on screen. */
export function PageOutput({ title, sub, tiles, groups, rows, item, note }: { title: string; sub: string; tiles: [string, string, string?][]; groups: FactGroup[]; rows: TxRow[]; item?: boolean; /** what the list was narrowed to */ note?: string }) {
  const { idx, toast } = useApp()
  const company = idx.data.company.legalName ?? idx.data.company.name
  const heads = item ? ['Date', 'Type', 'Document', 'Warehouse', 'Qty'] : ['Date', 'Type', 'Document', 'Due', 'Amount', 'Balance', 'Status']
  const cells = (r: TxRow) => item ? [fmtDate(r.date), r.kind, r.no, r.party ?? '', fmtQty(r.qty ?? 0)]
    : [fmtDate(r.date), r.kind, r.no, r.due ? fmtDate(r.due) : '', r.amount != null ? fmtAED(r.amount) : '', r.balance != null ? fmtAED(r.balance) : '', r.status ?? '']
  const right = (i: number) => (item ? i === 4 : i === 4 || i === 5) ? ' class="n"' : ''
  const sheet = () => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>body{font:12px/1.45 system-ui,sans-serif;color:#1e293b;margin:28px}${headCss(docColour(idx.data.company))}h2{font-size:13px;margin:0 0 4px}
    .sub{color:#64748b;margin:2px 0 14px}.tiles{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px}.tiles div{border:1px solid #cbd5e1;border-radius:8px;padding:8px 12px}.tiles span{display:block;color:#64748b;font-size:11px}
    .groups{columns:2;column-gap:28px;margin-bottom:8px}.groups section{break-inside:avoid;margin-bottom:12px}
    dl{display:grid;grid-template-columns:140px 1fr;gap:4px 12px;margin:0}dt{color:#64748b}dd{margin:0;overflow-wrap:anywhere}table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid #e2e8f0;padding:5px 6px;text-align:left}td.n,th.n{text-align:right}</style></head><body>
    ${letterhead(idx.data.company, [title, ''])}<div class="sub">${esc(sub)}</div>
    <div class="tiles">${tiles.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>
    <div class="groups">${groups.filter(g => g[1].length).map(([h, facts]) => `<section><h2>${esc(h)}</h2><dl>${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${k === RICH && isRich(v) ? richHtml(v) : esc(v)}</dd>`).join('')}</dl></section>`).join('')}</div>
    ${note ? `<p><b>${esc(tx('Transactions'))}:</b> ${esc(note)}</p>` : ''}<table><thead><tr>${heads.map((h, i) => `<th${right(i)}>${h}</th>`).join('')}</tr></thead><tbody>
    ${rows.map(r => `<tr>${cells(r).map((c, i) => `<td${right(i)}>${esc(c)}</td>`).join('')}</tr>`).join('')}
    </tbody></table>${letterfoot(idx.data.company)}<p style="color:#64748b;margin-top:14px">Printed ${esc(fmtDate(today()))} · PROfixs</p></body></html>`
  const print = () => printHtml(sheet(), 'profile')
  const pdf = () => { toast('info', 'Choose "Save as PDF" as the printer to save this profile as a PDF.'); setTimeout(print, 150) }
  // Export takes every matching row, like Print: the page itself as HTML, the transactions as Excel or CSV
  const fileName = title.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '')
  const html = () => { downloadText(`${fileName}-${today()}.html`, sheet(), 'text/html;charset=utf-8'); toast('ok', `Exported ${fileName}-${today()}.html.`) }
  const report = () => rowsReport(title, [sub, note].filter(Boolean).join(' · '), company, [heads, ...rows.map(cells)])
  return <>
    <Btn icon={<Printer size={16} />} onClick={print} data-testid="profile-print">Print</Btn>
    <DocWhatsApp testid="profile-wa" print={print} doc={() => ({ label: 'Profile', no: title, docId: fileName, file: `${fileName}-${today()}` })} />
    <ExportButton own={{ pdf, html }} read={report} testid="profile-export" />
  </>
}
