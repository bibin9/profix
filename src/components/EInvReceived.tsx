import { useEffect, useState } from 'react'
import { AlertTriangle, FileCode2, FileText, FlaskConical, RefreshCw } from 'lucide-react'
import { useApp } from '../lib/store'
import { eInvHandledOnServer, eInvReceiveOnServer, eInvReceivedDocOnServer, eInvReceivedOnServer, type SEInvConnection, type SEInvReceived } from '../lib/server'
import { DataTable } from './DataTable'
import { Badge, Btn, EmptyState, Field, Modal, Section } from './ui'
import { fmtDate, fmtNum } from '../lib/util'
import { t, tf } from '../lib/i18n'

/* 25 Dec: the e-invoices suppliers sent, each with where it stands in the books. "Make the bill" opens the New purchase bill
   filled in from it, over this screen; it is saved as a draft and submitted as every bill is. One button at a time is the
   next step, and it goes once the step is done. */
const STATE: Record<SEInvReceived['status'], [string, 'green' | 'blue' | 'amber' | 'red' | 'neutral']> = { new: ['New', 'blue'], draft: ['On a draft bill', 'amber'], billed: ['In the books', 'green'], done: ['Dealt with', 'green'], aside: ['Set aside', 'neutral'], unreadable: ['Cannot be read', 'red'] }
const KIND = { invoice: 'Invoice', 'credit-note': 'Credit note', unreadable: 'Unknown' }
const money = (v: string | null, c: string) => v === null ? '' : `${c} ${Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export function EInvReceived({ c, canEdit, onSetup }: { c: SEInvConnection | null; canEdit: boolean; onSetup: () => void }) {
  const { idx, busy, serverAct, toast } = useApp()
  const [rows, setRows] = useState<SEInvReceived[] | null>(null)
  const [open, setOpen] = useState('')
  useEffect(() => { eInvReceivedOnServer().then(setRows, () => setRows([])) }, [idx.data])
  if (!rows) return <p className="muted">{t('Loading…')}</p>
  const x = rows.find(r => r.id === open)
  const check = () => void serverAct(() => eInvReceiveOnServer()).then(r => { if (r) toast(r.error ? 'err' : 'ok', r.error ? tf('The provider could not be asked: {error}', { error: t(r.error) }) : r.count === 0 ? t('Nothing new has come.') : r.count === 1 ? t('1 supplier e-invoice came.') : tf('{n} supplier e-invoices came.', { n: r.count })) })
  return <>
    <Section title={t('E-invoices from suppliers')} actions={canEdit && c?.receiving ? <Btn icon={<RefreshCw size={15} />} disabled={busy} onClick={check} data-testid="einv-receive">{t('Check now')}</Btn> : undefined}>
      <p className="small muted" data-testid="einv-receive-state">{c?.tally ? t('TallyPrime handles your e-invoices, so none are received here.') : !c?.receiving ? <>{t('Receiving is off.')} {canEdit && <button type="button" className="link" onClick={onSetup}>{t('Switch it on in Setup')}</button>}</>
        : <>{t(c.provider === 'test' ? 'The test connection brings sample e-invoices when you press Check now.' : 'New ones are fetched every few minutes.')}{c.receivedAt ? ` ${tf('Last checked on {date}.', { date: fmtDate(c.receivedAt.slice(0, 10)) })}` : ''}</>}</p>
      {c?.receiving && c.receiveNote && <p className="small warn-text" role="alert" data-testid="einv-receive-problem">{tf('The last check for supplier e-invoices did not work: {error}', { error: t(c.receiveNote) })}</p>}
      <div data-testid="einv-received"><DataTable compact tools rows={rows.map(r => ({ _id: r.id, no: r.no || t('No number'), kind: t(KIND[r.kind]), supplier: r.supplier, date: r.date ?? '', due: r.dueDate ?? '', order: r.orderRef, total: money(r.total, r.currency), received: r.receivedAt.slice(0, 10), status: t(STATE[r.status][0]), tone: STATE[r.status][1], test: r.test }))}
        onRowClick={r => setOpen(String(r._id))} rowName={r => String(r.no)}
        cols={[{ key: 'no', label: 'No.' }, { key: 'kind', label: 'Type' }, { key: 'supplier', label: 'Supplier' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'due', label: 'Due', type: 'date' }, { key: 'order', label: 'Your order' }, { key: 'total', label: 'Total' }, { key: 'received', label: 'Received', type: 'date' },
          { key: 'status', label: 'Status', render: r => <span data-testid={`einv-received-status-${String(r.no)}`}><Badge tone={r.tone as 'green'}>{String(r.status)}</Badge>{r.test ? <span className="small muted"> {t('test')}</span> : null}</span> }]}
        empty={<EmptyState title={t('No supplier e-invoices yet')}>{t('Once receiving is on, the e-invoices your suppliers send appear here, ready to become bills.')}</EmptyState>} /></div>
    </Section>
    {x && <Received key={x.id} x={x} />}
  </>
}

function Received({ x }: { x: SEInvReceived }) {
  const { busy, serverAct, openDrawer, can } = useApp()
  const [d, setD] = useState<Awaited<ReturnType<typeof eInvReceivedDocOnServer>> | null>(null)
  const [aside, setAside] = useState(false)
  useEffect(() => { let on = true; eInvReceivedDocOnServer(x.id).then(r => { if (on) setD(r) }, () => undefined); return () => { on = false } }, [x.id])
  const bill = (b: { id: string; no: string }) => <button type="button" className="link" onClick={() => openDrawer({ kind: 'bill', id: b.id })} data-testid="einv-received-bill">{b.no}</button>
  const name = x.no || t('No number')
  return <Section title={`${name} · ${x.supplier || t('Unknown')}${x.total ? ` · ${money(x.total, x.currency)}` : ''}`} actions={<a className="btn" href={`/api/einvoicing/received/${encodeURIComponent(x.id)}/xml`} download data-testid="einv-received-xml"><FileCode2 size={15} aria-hidden /> {t('Download the XML')}</a>}>
    <div className="einv-send" data-testid="einv-received-doc">
      {x.test && <p className="small muted"><FlaskConical size={13} aria-hidden /> {t('It came through a test connection, so it is not a real e-invoice.')}</p>}
      {x.problem && <div className="einv-issues" role="alert" data-testid="einv-received-problem"><b><AlertTriangle size={15} aria-hidden /> {x.problem}</b><div className="small muted">{t('Ask the supplier to send it again, then set this one aside. Its file can be downloaded above.')}</div></div>}
      {x.kind !== 'unreadable' && <p className="small">{[x.trn && `${t('TRN')} ${x.trn}`, x.orderRef && `${t('Your order')} ${x.orderRef}`, x.net && `${t('Net')} ${money(x.net, x.currency)}`, x.vat && `${t('VAT')} ${money(x.vat, x.currency)}`].filter(Boolean).join(' · ')}</p>}
      {d?.hasPdf && <p className="small muted"><FileText size={13} aria-hidden /> {t('The supplier put a PDF of the invoice in it. It opens beside the bill and is kept with it.')}</p>}
      {d && d.lines.length > 0 && <div className="table-scroll"><table className="dt compact-table" data-testid="einv-received-lines"><thead><tr><th>{t('Description')}</th><th>{t('Code')}</th><th className="num">{t('Quantity')}</th><th className="num">{t('Price')}</th><th className="num">{t('Amount')}</th></tr></thead>
        <tbody>{d.lines.map((l, i) => <tr key={i}><td>{l.description}</td><td>{l.code}</td><td className="num">{fmtNum(Number(l.qty) || 0)}</td><td className="num">{money(l.price || null, '')}</td><td className="num">{money(l.amount || null, '')}</td></tr>)}</tbody></table></div>}
      {x.status === 'billed' && x.bill && <p className="small">{t('It is in the books as')} {bill(x.bill)}.</p>}
      {x.status === 'draft' && x.draft && <p className="small">{tf('It is on draft bill {no}, which has not been submitted yet.', { no: x.draft.no })}</p>}
      {x.kind === 'credit-note' && x.status === 'new' && <p className="small" data-testid="einv-received-credit">{x.credited ? <>{tf('It credits invoice {no}, which is bill', { no: x.billingRef })} {bill(x.credited)}. {t('Open the bill to record the return, then mark this as dealt with.')}</>
        : x.billingRef ? tf('It credits invoice {no}, which is not in your bills yet. Enter that bill first.', { no: x.billingRef }) : t('It does not say which invoice it credits. Ask the supplier.')}</p>}
      {(x.status === 'done' || x.status === 'aside') && <p className="small" data-testid="einv-received-handled">{tf(x.status === 'done' ? 'Marked as dealt with by {name} on {date}.' : 'Set aside by {name} on {date}.', { name: x.handledBy ?? '', date: fmtDate((x.handledAt ?? '').slice(0, 10)) })} {x.handledNote}</p>}
      <div className="row gap">
        {x.canBill && <Btn variant="primary" icon={<FileText size={15} />} disabled={busy} onClick={() => openDrawer({ kind: 'bill-new', einv: x.id })} data-testid="einv-received-make">{t('Make the bill')}</Btn>}
        {x.status === 'draft' && x.draft && <Btn variant="primary" onClick={() => openDrawer({ kind: 'posting-draft', id: x.draft!.id })} data-testid="einv-received-draft">{t('Open the draft')}</Btn>}
        {x.canDone && <Btn variant="primary" disabled={busy} onClick={() => void serverAct(() => eInvHandledOnServer(x.id, 'done'), tf('{no} is marked as dealt with.', { no: name }))} data-testid="einv-received-done">{t('Mark as dealt with')}</Btn>}
        {x.canAside && <Btn disabled={busy} onClick={() => setAside(true)} data-testid="einv-received-aside">{t('Set aside')}</Btn>}
        {x.canBack && can('finance', 'post') && <Btn disabled={busy} onClick={() => void serverAct(() => eInvHandledOnServer(x.id, null), tf('{no} is back in the list as new.', { no: name }))} data-testid="einv-received-back">{t('Bring back')}</Btn>}
      </div>
    </div>
    {aside && <AsideForm x={x} name={name} onClose={() => setAside(false)} />}
  </Section>
}

function AsideForm({ x, name, onClose }: { x: SEInvReceived; name: string; onClose: () => void }) {
  const { busy, serverAct } = useApp()
  const [note, setNote] = useState('')
  return <Modal title="Set this e-invoice aside" onClose={onClose} testid="einv-aside-form" actions={<><Btn variant="primary" disabled={busy || !note.trim()} onClick={() => void serverAct(() => eInvHandledOnServer(x.id, 'aside', note), tf('{no} is set aside.', { no: name })).then(r => { if (r) onClose() })} data-testid="einv-aside-save">{t('Set aside')}</Btn><Btn onClick={onClose}>{t('Cancel')}</Btn></>}>
    <p className="small muted">{t('For one that is not yours or was sent twice. It stays in the list with your reason, and can be brought back. The supplier is not told.')}</p>
    <Field label="Why it is set aside" required wide><input value={note} onChange={e => setNote(e.target.value)} maxLength={300} data-testid="einv-aside-note" /></Field>
  </Modal>
}
