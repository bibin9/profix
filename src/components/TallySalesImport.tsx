/* Settings › Data Import › From Tally: past sales (stationery checklist 10.5 and 10.6, 21 Dec). A Tally Day Book export's
   sales vouchers come in as read-only history, matched to the customers and items already in PROfixs by name, so each
   customer's old rates show in Customer Last Rates, in the price history on a line and as the last rate on a new order
   line. Nothing is posted: no invoice, stock or balance changes. Server build only; an administrator imports. */
import { useState } from 'react'
import { CheckCircle2, FileUp, History } from 'lucide-react'
import { useApp } from '../lib/store'
import { api } from '../lib/server'
import { Btn } from './ui'
import { t as tx } from '../lib/i18n'
import { fmtDate } from '../lib/util'

interface Preview {
  tallyCompany: string; errors: string[]; warnings: string[]; from: string | null; to: string | null
  counts: { vouchers: number; lines: number; customers: number; items: number; skippedLines: number; otherVouchers: number }
  unmatchedCustomers: string[]; unmatchedItems: string[]
  sample: { date: string; voucherNo: string; customer: string; sku: string; item: string; qty: string; rate: string }[]
}
const previewOnServer = (xml: string) => api<Preview>('POST', '/import/tally-sales/preview', { xml })
const importOnServer = (xml: string) => api<{ importId: string; counts: Preview['counts']; from: string | null; to: string | null; warnings: string[] }>('POST', '/import/tally-sales', { xml })

export function TallySalesImport() {
  const { can, serverAct, busy, toast } = useApp()
  const [xml, setXml] = useState('')
  const [name, setName] = useState('')
  const [pre, setPre] = useState<Preview | null>(null)
  const [done, setDone] = useState<string>('')
  const admin = can('settings', 'create')
  const onFile = async (f?: File) => {
    if (!f) return
    const b = new Uint8Array(await f.arrayBuffer())
    // Tally writes its XML in UTF-16 (Unicode) by default, sometimes in UTF-8
    const enc = b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : (b[0] === 0xff && b[1] === 0xfe) || b[1] === 0 ? 'utf-16le' : 'utf-8'
    const text = new TextDecoder(enc).decode(b)
    setXml(text); setName(f.name); setDone(''); setPre(null)
    try { setPre(await previewOnServer(text)) } catch (e) { toast('err', (e as Error).message) }
  }
  const run = async () => {
    const r = await serverAct(() => importOnServer(xml), x => `Tally sales history imported: ${x.counts.lines} lines from ${x.counts.vouchers} invoices, ${x.from ? fmtDate(x.from) : ''} to ${x.to ? fmtDate(x.to) : ''}. Old rates now show in Customer Last Rates.`)
    if (r) { setDone(`${r.counts.lines} lines from ${r.counts.vouchers} invoices (${r.counts.customers} customers, ${r.counts.items} items)`); setPre(null); setXml('') }
  }
  const c = pre?.counts
  return (
    <details className="card tsh" open={!!name || !!done} data-testid="tsh"><summary><History size={16} aria-hidden /> <b>{tx('Optional: past sales from Tally (old invoices and rates)')}</b></summary><div className="tsh-body">
      <p className="small muted">Bring in Tally's sales invoices as history, so every customer's old rates show in Customer Last Rates and on a new order line from the first day. Nothing is posted: no invoice, stock or balance changes. Import the Tally masters (customers and items) first; lines are matched to them by name.</p>
      <ol className="small">
        <li><b>TallyPrime:</b> Display › Day Book, press <kbd>Alt</kbd>+<kbd>F2</kbd> for the period, then <kbd>Alt</kbd>+<kbd>E</kbd> (Export), format <i>XML (Data Interchange)</i>.</li>
        <li><b>Tally.ERP 9:</b> Gateway of Tally › Display › Day Book, <kbd>F2</kbd> for the period, <kbd>Alt</kbd>+<kbd>E</kbd>, format <i>XML</i>.</li>
      </ol>
      {!admin ? <p className="small muted" data-testid="tsh-admin-only">Only an administrator can import.</p> : <>
        <div className="imp-actions">
          <label className="btn"><FileUp size={15} aria-hidden /> Choose the Day Book XML file<input type="file" accept=".xml,.txt" hidden onChange={e => { void onFile(e.target.files?.[0]); e.target.value = '' }} data-testid="tsh-file" /></label>
          {name && <span className="small muted">{name}</span>}
        </div>
        {done && <div className="card pad imp-done" data-testid="tsh-done"><CheckCircle2 size={18} aria-hidden /> <b>Tally sales history imported:</b> {done}. Open Sales › Customer Last Rates to see the old rates.</div>}
        {pre && c && <div className="card pad" data-testid="tsh-preview">
          <p className="small" data-testid="tsh-summary">{pre.tallyCompany && <><b>{pre.tallyCompany}</b>: </>}<b>{c.lines}</b> sales lines from <b>{c.vouchers}</b> invoices{pre.from ? <>, {fmtDate(pre.from)} to {fmtDate(pre.to!)}</> : null}, for {c.customers} customers and {c.items} items.{c.otherVouchers ? ` ${c.otherVouchers} other vouchers (receipts, purchases, returns, journals) are not brought in.` : ''}</p>
          {pre.errors.map(e => <p key={e} className="imp-err" data-testid="tsh-error">{e}</p>)}
          {pre.warnings.map(w => <p key={w} className="small" data-testid="tsh-warning">{w}</p>)}
          {pre.sample.length > 0 && <table className="dt compact-table" data-testid="tsh-sample"><thead><tr><th>Date</th><th>Voucher</th><th>Customer</th><th>Item</th><th className="num">Qty</th><th className="num">Rate</th></tr></thead>
            <tbody>{pre.sample.map((r, i) => <tr key={i}><td>{fmtDate(r.date)}</td><td>{r.voucherNo}</td><td className="nm-cell">{r.customer}</td><td className="nm-cell">{r.sku} · {r.item}</td><td className="num">{Number(r.qty)}</td><td className="num">{Number(r.rate).toFixed(2)}</td></tr>)}</tbody></table>}
          <div className="imp-actions">
            <Btn variant="primary" disabled={busy || !!pre.errors.length || !c.lines} onClick={() => void run()} data-testid="tsh-run">Import {c.lines} lines of sales history</Btn>
            <Btn variant="ghost" onClick={() => { setPre(null); setXml(''); setName('') }}>Clear</Btn>
          </div>
        </div>}
      </>}
    </div></details>
  )
}
