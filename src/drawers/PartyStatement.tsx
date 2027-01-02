import { useEffect, useState } from 'react'
import { DateSlicer } from '../components/DateSlicer'
import { FileText, Mail } from 'lucide-react'
import { useApp } from '../lib/store'
import { outstandingOnServer, statementOnServer, type SOutstanding, type SStatement } from '../lib/server'
import { partyShownName } from '../lib/partyRules'
import { Btn } from '../components/ui'
import { PaperScreen } from '../components/DocumentViewer'
import { ledgerView, outstandingView } from '../lib/statementPaper'
import { cx, fmtAED, fmtDate, today } from '../lib/util'
import { t as tx } from '../lib/i18n'
import { EmailButton } from '../components/EmailDoc'
import { WhatsAppButton } from '../components/WhatsApp'
import { draftForPartyStatement } from '../lib/whatsapp'
import { mailStatusOnServer } from '../lib/mailServer'
import { docFile } from '../lib/fileName'
import { paperFor, viewFile } from '../lib/paperView'

/**
 * Client notes 17 Dec (2.1): "Statement" on the customer (and supplier) profile. Full screen since 25 Dec, on the same
 * viewer and in the same design as every customer document, over the profile so the user never leaves it: choose the Ledger statement (every entry in the period with a running balance) or the Outstanding
 * statement (only what is unpaid on a date, with days overdue), see it, then save it as PDF or HTML, print or email it. The figures come from
 * the same server statements as Finance > Statements of Account.
 */
type Kind = 'ledger' | 'outstanding'
const n = (v: string | number | null | undefined) => Number(v ?? 0)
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
  // on the ledger statement, what is unpaid at its end: for the ageing in the company's own periods
  const [out, setOut] = useState<SOutstanding | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  // 21 Dec (stationery checklist 8.8): with the company's mail account set up, Email sends the statement PDF from PROfixs
  const [mailOn, setMailOn] = useState(false)
  useEffect(() => { if (can('finance', 'export')) mailStatusOnServer().then(r => setMailOn(r.ready), () => setMailOn(false)) }, [can])
  useEffect(() => {
    let live = true
    setErr(''); setBusy(true)
    const go = kind === 'ledger'
      ? (from <= to ? Promise.all([statementOnServer(side, id, from, to), outstandingOnServer(side, id, to)]).then(([r, o]) => { if (live) { setLed(r); setOut(o) } }) : Promise.reject(new Error(tx('The statement starts after it ends.'))))
      : outstandingOnServer(side, id, asOf).then(r => { if (live) setOut(r) })
    go.catch(e => { if (live) setErr((e as Error).message) }).finally(() => { if (live) setBusy(false) })
    return () => { live = false }
  }, [kind, side, id, from, to, asOf, refreshTick])
  const list = side === 'customer' ? idx.data.customers : idx.data.suppliers
  const p = list.find(x => x.id === id)
  const name = p ? partyShownName(p) : id
  const co = idx.data.company
  const st = kind === 'ledger' ? led : null, os = kind === 'outstanding' ? out : null
  const title = kind === 'ledger' ? tx('Ledger statement') : tx('Outstanding statement')
  const period = kind === 'ledger' ? `${fmtDate(from)} ${tx('to')} ${fmtDate(to)}` : `${tx('As of')} ${fmtDate(asOf)}`
  const view = !err && st ? ledgerView(idx.data, side, st, out) : !err && os ? outstandingView(idx.data, side, os) : null
  const email = p && 'email' in p ? (p as { email?: string }).email ?? '' : ''
  const body = [`${tx('Dear')} ${(p as { contact?: string } | undefined)?.contact || 'Sir or Madam'},`, '', `${tx('Please find your')} ${title.toLowerCase()} (${period}).`,
    st ? `Balance: ${fmtAED(n(st.closing))}.` : os ? `Outstanding: ${fmtAED(n(os.open))}${n(os.overdue) ? `, of which overdue ${fmtAED(n(os.overdue))}` : ''}.` : '', '', `${tx('Accounts team')}, ${co.name}`].join('\n')
  const ready = !!(st || os) && !busy && !err
  return <PaperScreen view={view} title={`${tx('Statement')}: ${name}`} onClose={onClose} testid="party-statement-popup"
    waiting={err ? <p className="neg" role="alert" data-testid="st-error">{err}</p> : <p className="muted" aria-busy="true">{tx('Loading…')}</p>}
    actions={html => <>
      {mailOn && can('finance', 'export') && ready && <EmailButton perm={['finance', 'export']} testid="st-email-send" pdf={html} doc={{ type: 'statement', id }}
        vars={() => ({ party: name, contact: (p as { contact?: string } | undefined)?.contact ?? '', docNo: title, date: period, amount: st ? fmtAED(n(st.closing)) : os ? fmtAED(n(os.open)) : '', company: co.name })}
        draft={() => ({ to: email, subject: `${title} · ${co.name}`, body, attachment: `${view ? viewFile(idx.data, view, view.make(idx.data, paperFor(co, view))) : docFile(co, { no: title, party: name })}.pdf` })} />}
      {!mailOn && email && can('finance', 'export') && <a className={cx('btn', !ready && 'btn-denied')} href={`mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(`${title} · ${co.name}`)}&body=${encodeURIComponent(body)}`} onClick={e => { if (!ready) e.preventDefault() }} data-testid="st-email"><Mail size={16} /> {tx('Email')}</a>}
      {ready && p && <WhatsAppButton perm={['finance', 'export']} testid="st-wa" pdf={html}
        draft={() => draftForPartyStatement(idx.data, side, id, kind === 'ledger' ? from : asOf, kind === 'ledger' ? to : asOf, st ? n(st.closing) : n(os?.ledger ?? os?.open), kind === 'ledger' ? undefined : `Outstanding-${p.code}-${asOf}`)} />}
    </>}
    toolbar={<>
      <div className="seg" role="tablist" aria-label={tx('Statement type')} data-testid="st-type">
        {(['ledger', 'outstanding'] as const).map(k => <button key={k} type="button" role="tab" aria-selected={kind === k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)} data-testid={`st-type-${k}`}>{k === 'ledger' ? tx('Ledger statement') : tx('Outstanding statement')}</button>)}
      </div>
      {kind === 'ledger' ? <>
        <label className="tf"><span>{tx('From')}</span><input type="date" value={from} max={to} onChange={e => e.target.value && setFrom(e.target.value)} data-testid="st-from" /></label>
        <label className="tf"><span>{tx('To')}</span><input type="date" value={to} max={today()} onChange={e => e.target.value && setTo(e.target.value)} data-testid="st-to" /></label>
        <DateSlicer from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b) }} max={today()} />
      </> : <><label className="tf"><span>{tx('As of')}</span><input type="date" value={asOf} max={today()} onChange={e => e.target.value && setAsOf(e.target.value)} data-testid="st-asof" /></label><DateSlicer from={asOf} onChange={setAsOf} max={today()} /></>}
      <p className="small muted">{kind === 'ledger' ? tx('Every entry with them in the period, with the running balance.') : tx('Only what is still unpaid on the date, with days overdue.')}</p>
      {busy && view && <p className="muted small" aria-busy="true">{tx('Loading…')}</p>}
    </>} />
}
