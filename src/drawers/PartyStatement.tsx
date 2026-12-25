import { useEffect, useState } from 'react'
import { FileText, Mail, Printer } from 'lucide-react'
import { useApp } from '../lib/store'
import { outstandingOnServer, statementOnServer, type SOutstanding, type SStatement } from '../lib/server'
import { printHtml } from '../lib/printDoc'
import { partyShownName } from '../lib/partyRules'
import { Btn, Modal } from '../components/ui'
import { cx, fmtAED, fmtDate, today } from '../lib/util'
import { t as tx, tf } from '../lib/i18n'
import { EmailButton } from '../components/EmailDoc'
import { WhatsAppButton } from '../components/WhatsApp'
import { draftForStatement } from '../lib/whatsapp'
import { mailStatusOnServer } from '../lib/mailServer'

/**
 * Client notes 17 Dec (2.1): "Statement" on the customer (and supplier) profile. A window over the profile, so the user
 * never leaves it: choose the Ledger statement (every entry in the period with a running balance) or the Outstanding
 * statement (only what is unpaid on a date, with days overdue), see it, then print or email it. The figures come from
 * the same server statements as Finance > Statements of Account.
 */
type Kind = 'ledger' | 'outstanding'
const n = (v: string | number | null | undefined) => Number(v ?? 0)
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const yearStart = () => `${today().slice(0, 4)}-01-01`

export function StatementButton({ side, id }: { side: 'customer' | 'supplier'; id: string }) {
  const { server, can } = useApp()
  const [open, setOpen] = useState(false)
  // the same access the server gives: Finance for both, Sales for customers
  if (!server || !(can('finance', 'view') || (side === 'customer' && can('sales', 'create')))) return null
  return <>
    <Btn icon={<FileText size={16} />} onClick={() => setOpen(true)} data-testid="party-statement">{tx('Statement')}</Btn>
    {open && <PartyStatement side={side} id={id} onClose={() => setOpen(false)} />}
  </>
}

export function PartyStatement({ side, id, onClose }: { side: 'customer' | 'supplier'; id: string; onClose: () => void }) {
  const { idx, can, refreshTick } = useApp()
  const [kind, setKind] = useState<Kind>('ledger')
  const [from, setFrom] = useState(yearStart())
  const [to, setTo] = useState(today())
  const [asOf, setAsOf] = useState(today())
  const [led, setLed] = useState<SStatement | null>(null)
  const [out, setOut] = useState<SOutstanding | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  // 21 Dec (stationery checklist 8.8): with the company's mail account set up, Email sends the statement PDF from PROfix
  const [mailOn, setMailOn] = useState(false)
  useEffect(() => { if (can('finance', 'export')) mailStatusOnServer().then(r => setMailOn(r.ready), () => setMailOn(false)) }, [can])
  useEffect(() => {
    let live = true
    setErr(''); setBusy(true)
    const go = kind === 'ledger'
      ? (from <= to ? statementOnServer(side, id, from, to).then(r => { if (live) setLed(r) }) : Promise.reject(new Error(tx('The statement starts after it ends.'))))
      : outstandingOnServer(side, id, asOf).then(r => { if (live) setOut(r) })
    go.catch(e => { if (live) setErr((e as Error).message) }).finally(() => { if (live) setBusy(false) })
    return () => { live = false }
  }, [kind, side, id, from, to, asOf, refreshTick])
  const list = side === 'customer' ? idx.data.customers : idx.data.suppliers
  const p = list.find(x => x.id === id)
  const name = p ? partyShownName(p) : id
  const co = idx.data.company
  const st = kind === 'ledger' ? led : null, os = kind === 'outstanding' ? out : null
  const ag = (st ?? os)?.aging
  const agingRows = ag ? ([['Not due', ag.current], ['1–30 days', ag.d30], ['31–60', ag.d60], ['61–90', ag.d90], ['Over 90', ag.over]] as const) : []
  const title = kind === 'ledger' ? tx('Ledger statement') : tx('Outstanding statement')
  const period = kind === 'ledger' ? `${fmtDate(from)} ${tx('to')} ${fmtDate(to)}` : `${tx('As of')} ${fmtDate(asOf)}`
  const html = () => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)} ${esc(name)}</title><style>body{font:12px/1.4 system-ui,sans-serif;margin:28px;color:#0f1b2d}table{width:100%;border-collapse:collapse;margin-top:12px}th,td{border:1px solid #cbd5e1;padding:5px 6px;text-align:left}td.n,th.n{text-align:right}h2{margin:12px 0 2px}.ag{display:flex;gap:8px;margin-top:12px}.ag div{border:1px solid #cbd5e1;border-radius:6px;padding:6px 10px}</style></head><body>
<p><b>${esc(co.legalName ?? co.name)}</b>${co.trn ? `<br>TRN ${esc(co.trn)}` : ''}</p><h2>${esc(title)}: ${esc(name)}</h2><p>${esc(period)}</p>
${st ? `<table><thead><tr><th>Date</th><th>Document</th><th>Details</th><th class="n">Debit</th><th class="n">Credit</th><th class="n">Balance</th></tr></thead><tbody><tr><td>${fmtDate(from)}</td><td></td><td>Opening balance</td><td></td><td></td><td class="n">${fmtAED(n(st.opening))}</td></tr>
${st.lines.map(l => `<tr><td>${fmtDate(l.date)}</td><td>${esc(l.doc)}</td><td>${esc(l.memo)}</td><td class="n">${n(l.debit) ? fmtAED(n(l.debit)) : ''}</td><td class="n">${n(l.credit) ? fmtAED(n(l.credit)) : ''}</td><td class="n">${fmtAED(n(l.balance))}</td></tr>`).join('')}</tbody></table><p><b>Balance ${fmtDate(to)}: ${fmtAED(n(st.closing))}</b></p>` : ''}
${os ? `<table><thead><tr><th>${side === 'customer' ? 'Invoice' : 'Bill'}</th><th>Date</th><th>Due</th><th class="n">Days overdue</th><th class="n">Total</th><th class="n">Outstanding</th></tr></thead><tbody>
${os.docs.map(d => `<tr><td>${esc(d.docNo)}</td><td>${fmtDate(d.date)}</td><td>${fmtDate(d.due)}</td><td class="n">${d.days || ''}</td><td class="n">${fmtAED(n(d.total))}</td><td class="n">${fmtAED(n(d.balance))}</td></tr>`).join('')}</tbody></table>
<p><b>Outstanding ${fmtAED(n(os.open))}</b>${n(os.overdue) ? ` · of which overdue ${fmtAED(n(os.overdue))}` : ''}${Math.abs(n(os.onAccount)) > 0.005 ? `<br>On account (advances, unapplied credit, journals): ${fmtAED(n(os.onAccount))}<br><b>Balance ${fmtAED(n(os.ledger))}</b>` : ''}</p>` : ''}
${agingRows.length ? `<div class="ag">${agingRows.map(([k, v]) => `<div><small>${k}</small><br><b>${fmtAED(n(v))}</b></div>`).join('')}</div>` : ''}
<p style="color:#64748b;margin-top:14px">Printed ${fmtDate(today())}</p></body></html>`
  const email = p && 'email' in p ? (p as { email?: string }).email ?? '' : ''
  const body = [`${tx('Dear')} ${(p as { contact?: string } | undefined)?.contact || 'Sir or Madam'},`, '', `${tx('Please find your')} ${title.toLowerCase()} (${period}).`,
    st ? `Balance: ${fmtAED(n(st.closing))}.` : os ? `Outstanding: ${fmtAED(n(os.open))}${n(os.overdue) ? `, of which overdue ${fmtAED(n(os.overdue))}` : ''}.` : '', '', `${tx('Accounts team')}, ${co.name}`].join('\n')
  const ready = !!(st || os) && !busy && !err
  return <Modal wide title={`${tx('Statement')}: ${name}`} onClose={onClose} testid="party-statement-popup"
    actions={<><Btn onClick={onClose} data-testid="st-close">{tx('Close')}</Btn>
      {mailOn && can('finance', 'export') && ready && <EmailButton perm={['finance', 'export']} testid="st-email-send" pdf={html} doc={{ type: 'statement', id }}
        vars={() => ({ party: name, contact: (p as { contact?: string } | undefined)?.contact ?? '', docNo: title, date: period, amount: st ? fmtAED(n(st.closing)) : os ? fmtAED(n(os.open)) : '', company: co.name })}
        draft={() => ({ to: email, subject: `${title} · ${co.name}`, body, attachment: `${title} ${name}.pdf`.replace(/[\\/:*?"<>|]+/g, ' ') })} />}
      {!mailOn && email && can('finance', 'export') && <a className={cx('btn', !ready && 'btn-denied')} href={`mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(`${title} · ${co.name}`)}&body=${encodeURIComponent(body)}`} onClick={e => { if (!ready) e.preventDefault() }} data-testid="st-email"><Mail size={16} /> {tx('Email')}</a>}
      {side === 'customer' && ready && idx.data.customers.some(x => x.id === id) && <WhatsAppButton perm={['finance', 'export']} testid="st-wa" pdf={html}
        draft={() => { const w = draftForStatement(idx.data, id, kind === 'ledger' ? from : asOf, kind === 'ledger' ? to : asOf, st ? n(st.closing) : n(os?.ledger ?? os?.open)); return kind === 'ledger' ? w : { ...w, attachment: `Outstanding-${p?.code ?? id}-${asOf}.pdf` } }} />}
      <Btn variant="primary" icon={<Printer size={16} />} disabled={!ready} onClick={() => printHtml(html(), 'statement')} data-testid="st-print">{tx('Print')}</Btn></>}>
    <div className="seg" role="tablist" aria-label={tx('Statement type')} data-testid="st-type">
      {(['ledger', 'outstanding'] as const).map(k => <button key={k} type="button" role="tab" aria-selected={kind === k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)} data-testid={`st-type-${k}`}>{k === 'ledger' ? tx('Ledger statement') : tx('Outstanding statement')}</button>)}
    </div>
    <p className="small muted">{kind === 'ledger' ? tx('Every entry with them in the period, with the running balance.') : tx('Only what is still unpaid on the date, with days overdue.')}</p>
    <div className="toolbar">
      {kind === 'ledger' ? <>
        <label className="tf"><span>{tx('From')}</span><input type="date" value={from} max={to} onChange={e => e.target.value && setFrom(e.target.value)} data-testid="st-from" /></label>
        <label className="tf"><span>{tx('To')}</span><input type="date" value={to} max={today()} onChange={e => e.target.value && setTo(e.target.value)} data-testid="st-to" /></label>
      </> : <label className="tf"><span>{tx('As of')}</span><input type="date" value={asOf} max={today()} onChange={e => e.target.value && setAsOf(e.target.value)} data-testid="st-asof" /></label>}
    </div>
    {err && <p className="neg" role="alert" data-testid="st-error">{err}</p>}
    {busy && <p className="muted small" aria-busy="true">{tx('Loading…')}</p>}
    {!busy && st && <div className="table-scroll" data-testid="st-ledger"><table className="dt compact-table"><thead><tr><th>{tx('Date')}</th><th>{tx('Document')}</th><th>{tx('Details')}</th><th className="num">{tx('Debit')}</th><th className="num">{tx('Credit')}</th><th className="num">{tx('Balance')}</th></tr></thead>
      <tbody><tr><td>{fmtDate(from)}</td><td /><td>{tx('Opening balance')}</td><td /><td /><td className="num" data-testid="st-opening">{fmtAED(n(st.opening))}</td></tr>
        {st.lines.map((l, i) => <tr key={i}><td>{fmtDate(l.date)}</td><td>{l.doc}</td><td className="wrap">{l.memo}</td><td className="num">{n(l.debit) ? fmtAED(n(l.debit)) : ''}</td><td className="num">{n(l.credit) ? fmtAED(n(l.credit)) : ''}</td><td className="num">{fmtAED(n(l.balance))}</td></tr>)}</tbody>
      <tfoot><tr><td colSpan={3}><b>{tf('Balance {d}', { d: fmtDate(to) })}</b></td><td className="num">{fmtAED(n(st.debits))}</td><td className="num">{fmtAED(n(st.credits))}</td><td className="num"><b data-testid="st-closing">{fmtAED(n(st.closing))}</b></td></tr></tfoot></table></div>}
    {!busy && os && <div className="table-scroll" data-testid="st-outstanding">{os.docs.length ? <table className="dt compact-table"><thead><tr><th>{tx(side === 'customer' ? 'Invoice' : 'Bill')}</th><th>{tx('Date')}</th><th>{tx('Due')}</th><th className="num">{tx('Days overdue')}</th><th className="num">{tx('Total')}</th><th className="num">{tx('Outstanding')}</th></tr></thead>
      <tbody>{os.docs.map(d => <tr key={d.id}><td>{d.docNo}</td><td>{fmtDate(d.date)}</td><td>{fmtDate(d.due)}</td><td className={cx('num', d.days > 0 && 'neg')}>{d.days || ''}</td><td className="num">{fmtAED(n(d.total))}</td><td className="num">{fmtAED(n(d.balance))}</td></tr>)}</tbody>
      <tfoot><tr><td colSpan={5}><b>{tx('Outstanding')}</b>{n(os.overdue) ? <span className="neg"> · {tf('of which overdue {v}', { v: fmtAED(n(os.overdue)) })}</span> : null}</td><td className="num"><b data-testid="st-open">{fmtAED(n(os.open))}</b></td></tr>
        {Math.abs(n(os.onAccount)) > 0.005 && <><tr><td colSpan={5} className="muted">{tx('On account (advances, unapplied credit, journals)')}</td><td className="num" data-testid="st-on-account">{fmtAED(n(os.onAccount))}</td></tr>
          <tr><td colSpan={5}><b>{tx('Balance')}</b></td><td className="num"><b data-testid="st-balance">{fmtAED(n(os.ledger))}</b></td></tr></>}</tfoot></table>
      : <><p className="muted" data-testid="st-none">{tx(side === 'customer' ? 'No unpaid invoice: every invoice is settled.' : 'No unpaid bill: every bill is settled.')}</p>
        {/* an advance, unapplied credit or a journal can still leave a balance with no open document */}
        {Math.abs(n(os.onAccount)) > 0.005 && <table className="dt compact-table"><tbody><tr><td className="muted">{tx('On account (advances, unapplied credit, journals)')}</td><td className="num" data-testid="st-on-account">{fmtAED(n(os.onAccount))}</td></tr>
          <tr><td><b>{tx('Balance')}</b></td><td className="num"><b data-testid="st-balance">{fmtAED(n(os.ledger))}</b></td></tr></tbody></table>}</>}</div>}
    {!busy && ag && <div className="aging-strip" data-testid="st-aging">{agingRows.map(([k, v]) => <div key={k} className={cx(n(v) > 0 && k !== 'Not due' && 'late')}><small>{tx(k)}</small><b>{fmtAED(n(v))}</b></div>)}</div>}
  </Modal>
}
