/* BR-109 (20 Dec): stock transfer request and approval between branches.
 * The receiving branch asks for stock (Save makes a draft, Submit sends it); the sending branch approves all, approves
 * less on some lines with a reason, or rejects with a reason; it dispatches with the vehicle and driver and prints a dispatch
 * note; the receiving branch receives line by line and reports what is short or damaged, which stays in transit until the
 * sender takes it back or Owner or Finance writes it off. A transfer sent without a request can be refused on arrival. */
import { DocWhatsApp } from '../components/WhatsApp'
import { ItemFacts, ItemCols, ItemHeads } from '../components/ItemFacts'
import { usePages } from '../components/PagedRows'
import { PRINT_TAGLINE } from '../lib/brand'
import { useOnRefresh } from '../lib/useOnRefresh'
import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Send, Check, X, Truck, Printer, Undo2, Trash2, Ban } from 'lucide-react'
import { useApp } from '../lib/store'
import { t as tx, tf } from '../lib/i18n'
import { Drawer, Field, Modal, AsideBlock, AsideRow } from '../components/ui'
import { Btn, LineEditor, Actions, type EditLine, lineDesc } from './common'
import { MasterSelect } from '../components/MasterSelect'
import { QtyInput } from '../components/QtyInput'
import { transferable } from '../lib/itemChecks'
import { fmtDate, fmtQty, today, addDays } from '../lib/util'
import { printHtml, factsPrint } from '../lib/printDoc'
import { transferPaper } from '../lib/officePaper'
import { templateFor } from '../lib/paperTemplate'
import { viewHtml } from '../lib/paperView'
import { docColour, headCss, letterfoot, letterhead } from '../lib/letterhead'
import type { CompanyProfile } from '../lib/types'
import { transferLeft } from '../lib/docFacts'
import type { Transfer } from '../lib/types'
import {
  transferSourcesOnServer, sourceStockOnServer, requestTransferOnServer, updateTransferOnServer, draftSaved, submitTransferRequestOnServer, approveTransferOnServer, rejectTransferOnServer,
  dispatchTransferOnServer, refuseTransferOnServer, settleTransferOnServer, cancelTransferOnServer, type TransferSource,
} from '../lib/server'

/** Available stock at a warehouse of any branch (quantities only), read once per warehouse. */
function useSourceStock(wh: string) {
  const [rows, setRows] = useState<Map<string, number> | null>(null)
  useEffect(() => {
    let live = true
    setRows(null)
    if (!wh) return
    sourceStockOnServer(wh).then(r => { if (live) setRows(new Map(r.map(x => [x.sku, Number(x.available)]))) }, () => { if (live) setRows(new Map()) })
    return () => { live = false }
  }, [wh])
  useOnRefresh(() => { if (wh) sourceStockOnServer(wh).then(r => setRows(new Map(r.map(x => [x.sku, Number(x.available)]))), () => undefined) })
  return rows
}

/** New request: from a warehouse of another branch, to one of mine, items and quantities, needed by and why. */
export function TransferRequestNew({ preset, edit, start }: { /** 28 Dec: what Copy on a saved document starts it with */ start?: Record<string, unknown>; preset?: { sku?: string; toWh?: string; fromWh?: string; qty?: number }; /** change this request while it is a draft (22 Dec) */ edit?: string }) {
  const { idx, prefs, openDrawer, serverAct, busy } = useApp()
  const [sources, setSources] = useState<TransferSource[]>([])
  useEffect(() => { transferSourcesOnServer().then(setSources, () => setSources([])) }, [])
  useOnRefresh(() => void transferSourcesOnServer().then(setSources, () => undefined))
  const mine = idx.data.warehouses
  const old = edit ? idx.data.transfers.find(x => x.id === edit) : undefined
  const cf = (start ?? {}) as Partial<{ fromWh: string; toWh: string; reason: string; lines: EditLine[] }>
  const [toWh, setToWh] = useState(old?.toWh ?? cf.toWh ?? preset?.toWh ?? (prefs.warehouse !== 'all' && mine.some(w => w.id === prefs.warehouse) ? prefs.warehouse : mine[0]?.id ?? ''))
  const toBranch = mine.find(w => w.id === toWh)?.branchId
  const [fromWh, setFromWh] = useState(old?.fromWh ?? cf.fromWh ?? preset?.fromWh ?? '')
  const [neededBy, setNeededBy] = useState(old ? old.neededBy ?? '' : addDays(today(), 3))
  const [reason, setReason] = useState(old?.reason ?? cf.reason ?? '')
  const [note, setNote] = useState(old?.note ?? '')
  const [lines, setLines] = useState<EditLine[]>(old ? old.lines.map(l => ({ sku: l.sku, qty: l.requested ?? l.qty, ...lineDesc(l) })) : cf.lines ?? (preset?.sku ? [{ sku: preset.sku, qty: preset.qty ?? 1 }] : []))
  const avail = useSourceStock(fromWh)
  const from = sources.find(s => s.id === fromWh)
  const branches = useMemo(() => [...new Map(sources.map(s => [s.branchId, s.branchName])).entries()], [sources])
  const noLines = !lines.some(l => l.sku && Number(l.qty) > 0)
  const why = !fromWh ? tx('Choose the warehouse to ask from.') : !toWh ? tx('Choose your warehouse the stock goes to.') : noLines ? tx('Add at least one item with a quantity.')
    : reason.trim().length < 3 ? tx('Say why the stock is needed.') : ''
  const sent = lines.filter(l => l.sku && Number(l.qty) > 0).map(l => ({ sku: l.sku, qty: Number(l.qty), ...lineDesc(l) }))
  const save = () => void serverAct(() => old ? updateTransferOnServer(old.id, { fromWh, toWh, note, lines: sent, request: { neededBy, reason: reason.trim() } }) : requestTransferOnServer({ fromWh, toWh, neededBy, reason: reason.trim(), note, lines: sent }),
    r => r.kind === 'request' && from?.branchId !== toBranch
      ? draftSaved(r, tf('Request {no}', { no: r.docNo }), tf('Request {no} saved as a draft. Submit it when it is ready.', { no: r.docNo }), tf('Request {no} sent to {wh}. They approve it and dispatch the stock.', { no: r.docNo, wh: from?.name ?? '' }))
      : draftSaved(r, tf('Transfer {no}', { no: r.docNo }), tf('Transfer {no} saved as draft.', { no: r.docNo }), tf('Transfer {no} saved and dispatched. Stock is now in transit.', { no: r.docNo })))
    .then(r => { if (r) openDrawer({ kind: 'transfer', id: r.id }, true) })
  return (
    <Drawer wide title={old ? tf('Edit request {no}', { no: old.no }) : tx('Request stock from another branch')} subtitle={<span className="muted small">{tx('Saved as a draft. Submit it to the other branch when it is ready; nothing moves until they approve and dispatch it.')}</span>}
      footer={<Actions><Btn perm={['inventory', 'create']} variant="primary" disabled={busy || !!why} title={why || undefined} onClick={save} data-testid="trq-save">{tx('Save')}</Btn></Actions>}>
      <div className="form-grid">
        <Field label={tx('Ask from (source)')} required>
          <select value={fromWh} onChange={e => setFromWh(e.target.value)} data-testid="trq-from">
            <option value="">{tx('Choose warehouse…')}</option>
            {branches.map(([bid, bname]) => <optgroup key={bid} label={bname}>{sources.filter(s => s.branchId === bid && s.id !== toWh).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>)}
          </select>
        </Field>
        <Field label={tx('To (my warehouse)')} required>
          <MasterSelect kind="warehouse" value={toWh} onChange={setToWh} testid="trq-to">
            <option value="">{tx('Choose warehouse…')}</option>
            {idx.data.branches.map(b => <optgroup key={b.id} label={b.name}>{mine.filter(w => w.branchId === b.id && w.id !== fromWh).map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</optgroup>)}
          </MasterSelect>
        </Field>
        <Field label={tx('Needed by')}><input type="date" value={neededBy} min={today()} onChange={e => setNeededBy(e.target.value)} data-testid="trq-needed" /></Field>
        <Field label={tx('Why it is needed')} required wide><input value={reason} onChange={e => setReason(e.target.value)} maxLength={300} placeholder={tx('For example: customer order, running low')} data-testid="trq-reason" /></Field>
        <Field label={tx('Note')} wide><input value={note} onChange={e => setNote(e.target.value)} maxLength={500} placeholder={tx('Optional reference')} data-testid="trq-note" /></Field>
      </div>
      {from && from.branchId === toBranch && <p className="callout small" data-testid="trq-same-branch">{tx('Both warehouses are in the same branch, so no approval is needed: this is saved as an ordinary draft transfer.')}</p>}
      <LineEditor wh={fromWh} lines={lines} onChange={setLines} pick={transferable} pickRefused={i => tf('{sku} is a service or non-stock item: it is never in a warehouse, so it cannot be transferred.', { sku: i.sku })} info={(sku, qty) => {
        if (!fromWh) return null
        const a = avail?.get(sku)
        return <span className={a !== undefined && qty > a ? 'neg' : ''} data-testid={`trq-avail-${sku}`}>{from?.name.replace(' Warehouse', '')}: <b>{avail ? fmtQty(a ?? 0) : '…'}</b> {tx('available')}{a !== undefined && qty > a ? ` · ${tx('more than they have')}` : ''}</span>
      }} />
    </Drawer>
  )
}

/** The request's own facts beside the transfer: why, by when, who decided, and the vehicle and driver. */
export function TransferRequestAside({ t }: { t: Transfer }) {
  if (t.kind !== 'request' && !t.vehicle && !t.driver && !t.rejectReason) return null
  return (
    <AsideBlock title={t.kind === 'request' ? tx('Request') : tx('Dispatch')}>
      {t.kind === 'request' && t.reason && <AsideRow label={tx('Why it is needed')}><span data-testid="trq-show-reason">{t.reason}</span></AsideRow>}
      {t.kind === 'request' && t.neededBy && <AsideRow label={tx('Needed by')}><span data-testid="trq-show-needed">{fmtDate(t.neededBy)}</span></AsideRow>}
      {t.decidedBy && <AsideRow label={t.status === 'Rejected' ? tx('Decided by') : tx('Approved by')}>{t.decidedBy}</AsideRow>}
      {t.rejectReason && <AsideRow label={tx('Why it was turned down')}><span className="neg" data-testid="trq-show-reject">{t.rejectReason}</span></AsideRow>}
      {t.vehicle && <AsideRow label={tx('Vehicle')}><span data-testid="trq-show-vehicle">{t.vehicle}</span></AsideRow>}
      {t.driver && <AsideRow label={tx('Driver')}><span data-testid="trq-show-driver">{t.driver}</span></AsideRow>}
    </AsideBlock>
  )
}

/** The dispatch note: what left, from where to where, on which vehicle with which driver, signed on both ends. */
export function printTransferNote(t: Transfer, names: { from: string; to: string; company: CompanyProfile }, itemName: (sku: string) => string, facts?: (sku: string, desc?: string) => string) {
  const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
  const rows = t.lines.filter(l => l.qty > 0).map((l, i) => `<tr><td>${i + 1}</td><td><b>${esc(l.sku)}</b><br>${esc(itemName(l.sku))}${facts?.(l.sku, l.desc) ?? ''}</td><td class="n">${fmtQty(l.qty)}</td><td></td></tr>`).join('')
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Dispatch note ${esc(t.no)}</title><style>
    body{font:13px/1.45 system-ui,Segoe UI,Arial,sans-serif;color:#111;margin:28px}${headCss(docColour(names.company))}
    .grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin:16px 0}.box{border:1px solid #ccc;border-radius:6px;padding:10px}.box h3{margin:0 0 6px;font-size:12px;text-transform:uppercase;color:#555}
    table{width:100%;border-collapse:collapse;margin-top:8px}th,td{border:1px solid #ccc;padding:6px 8px;text-align:left}td.n,th.n{text-align:right}.foot{margin-top:24px;color:#666;font-size:11px}</style></head><body>
    ${letterhead(names.company, ['Stock Transfer Dispatch Note', 'إذن صرف تحويل مخزون'])}
    <div class="grid"><div class="box"><h3>From</h3><b>${esc(names.from)}</b></div><div class="box"><h3>To</h3><b>${esc(names.to)}</b></div>
    <div class="box"><h3>Document</h3>Transfer <b>${esc(t.no)}</b><br>Dispatched ${esc(t.dispatch ? fmtDate(t.dispatch.date) : fmtDate(today()))}${t.reason ? `<br>Reason: ${esc(t.reason)}` : ''}</div>
    <div class="box"><h3>Vehicle and driver</h3>${esc(t.vehicle || '—')}<br>${esc(t.driver || '—')}</div></div>
    <table><thead><tr><th>#</th><th>Item</th><th class="n">Qty sent</th><th>Qty received / remarks</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="grid" style="margin-top:28px"><div class="box"><h3>Dispatched by (name, signature)</h3><br><br></div><div class="box"><h3>Received by (name, signature, date)</h3><br><br></div></div>
    ${letterfoot(names.company)}<div class="foot">Prepared in PROfixs · no prices are shown on a dispatch note${PRINT_TAGLINE}</div></body></html>`
  printHtml(html, 'transfer-note')
}

type Ask = null | 'approve' | 'reject' | 'dispatch' | 'refuse' | 'return' | 'write_off'
/**
 * The request's buttons, each only when it is this user's valid next step (the server's actions say which), and their popups.
 * Shown in the transfer's footer beside the existing buttons.
 */
export type TransferAsk = Ask
/** The popup this transfer has open: kept by the panel, so the buttons (in the footer, which a phone folds) and the popups
 *  (in the panel's body) share it. */
export const useTransferAsk = () => useState<Ask>(null)
export function TransferRequestButtons({ t, fromName, toName, ask: [, setAsk] }: { t: Transfer; fromName: string; toName: string; ask: ReturnType<typeof useTransferAsk> }) {
  const { idx, serverAct, busy, closeDrawer } = useApp()
  const may = (a: string) => !!t.actions?.includes(a)
  const open = (a: Ask) => setAsk(a)
  const note = () => templateFor(idx.data.company, 'transfer-note') ? printHtml(viewHtml(idx.data, { file: t.no, make: d => transferPaper(d, t, fromName, toName) }), 'transfer-note') : printTransferNote(t, { from: fromName, to: toName, company: idx.data.company }, sku => idx.items.get(sku)?.name ?? sku, (sku, desc) => factsPrint(idx.items.get(sku), desc))
  return <>
    {may('submit_request') && <Btn perm={['inventory', 'create']} variant="primary" icon={<Send size={16} />} disabled={busy} data-testid="trq-submit"
      onClick={() => void serverAct(() => submitTransferRequestOnServer(t.id), r => tf('Request {no} sent to {wh}. They approve it and dispatch the stock.', { no: r.docNo, wh: fromName }))}>{tx('Submit')}</Btn>}
    {may('approve') && <Btn perm={['inventory', 'post']} variant="primary" icon={<Check size={16} />} disabled={busy} data-testid="trq-approve" onClick={() => open('approve')}>{tx('Approve')}</Btn>}
    {may('reject') && <Btn perm={['inventory', 'post']} variant="danger" icon={<X size={16} />} disabled={busy} data-testid="trq-reject" onClick={() => open('reject')}>{tx('Reject')}</Btn>}
    {(t.status === 'Approved' || t.status === 'Part approved') && may('dispatch') && <Btn perm={['inventory', 'post']} variant="primary" icon={<Truck size={16} />} disabled={busy} data-testid="trq-dispatch" onClick={() => open('dispatch')}>{tx('Dispatch')}</Btn>}
    {t.status === 'Requested' && may('cancel') && <Btn variant="ghost" icon={<Ban size={16} />} disabled={busy} data-testid="trq-withdraw" onClick={() => void serverAct(() => cancelTransferOnServer(t.id), tf('Request {no} withdrawn.', { no: t.no })).then(r => { if (r) closeDrawer() })}>{tx('Withdraw request')}</Btn>}
    {may('refuse') && <Btn perm={['inventory', 'post']} variant="danger" icon={<Undo2 size={16} />} disabled={busy} data-testid="trq-refuse" onClick={() => open('refuse')}>{tx('Refuse transfer')}</Btn>}
    {may('return') && <Btn perm={['inventory', 'post']} icon={<Undo2 size={16} />} disabled={busy} data-testid="trq-return" onClick={() => open('return')}>{tx('Take back short goods')}</Btn>}
    {may('write_off') && <Btn perm={['finance', 'post']} variant="danger" icon={<Trash2 size={16} />} disabled={busy} data-testid="trq-writeoff" onClick={() => open('write_off')}>{tx('Write off short goods')}</Btn>}
    {t.dispatch && <Btn icon={<Printer size={16} />} onClick={note} data-testid="trq-print">{tx('Print dispatch note')}</Btn>}
    {t.dispatch && <DocWhatsApp testid="trq-wa" print={note} doc={() => ({ label: 'Stock transfer dispatch note', no: t.no, docId: t.id, date: fmtDate(t.dispatch!.date) })} />}

  </>
}

/** The popups of the request's steps: approve (per line), dispatch (vehicle and driver), and the ones that need a reason. */
export function TransferRequestPopups({ t, fromName, toName, ask: [ask, setAsk] }: { t: Transfer; fromName: string; toName: string; ask: ReturnType<typeof useTransferAsk> }) {
  const { idx, serverAct, busy } = useApp()
  const [reason, setReason] = useState('')
  const [qty, setQty] = useState<Record<number, number>>({})
  const [why, setWhy] = useState<Record<number, string>>({})
  const [vehicle, setVehicle] = useState('')
  const [driver, setDriver] = useState('')
  const src = useSourceStock(ask === 'approve' ? t.fromWh : '')
  // a popup opens empty each time
  useEffect(() => { setReason(''); setQty({}); setWhy({}); setVehicle(''); setDriver('') }, [ask])
  const asked = (l: Transfer['lines'][number]) => l.requested ?? l.qty
  const approveLines = t.lines.map((l, i) => ({ lineNo: l.lineNo ?? i + 1, sku: l.sku, desc: l.desc, asked: asked(l), qty: qty[l.lineNo ?? i + 1] ?? asked(l), reason: (why[l.lineNo ?? i + 1] ?? '').trim() }))
  const approveWhy = approveLines.every(l => l.qty <= 0) ? tx('Nothing is approved. To turn the request down, use Reject.')
    : approveLines.some(l => l.qty < l.asked && l.reason.length < 3) ? tx('Say why less is approved on each line you cut.') : ''
  const settleLeft = t.lines.reduce((s, l) => s + Math.max(0, Math.min((l.short ?? 0) - (l.returned ?? 0) - (l.writtenOff ?? 0), transferLeft(l))), 0)
  const done = () => { setAsk(null) }
  if (!ask) return null
  return createPortal(<>
    {ask === 'approve' && <Modal entry wide title={tf('Approve request {no}', { no: t.no })} onClose={done} testid="trq-approve-popup" actions={<>
      <Btn variant="primary" icon={<Check size={16} />} disabled={busy || !!approveWhy} title={approveWhy || undefined} data-testid="trq-approve-save"
        onClick={() => void serverAct(() => approveTransferOnServer(t.id, approveLines.map(l => ({ lineNo: l.lineNo, qty: l.qty, ...(l.qty < l.asked ? { reason: l.reason } : {}) }))),
          r => r.status === 'part_approved' ? tf('{no} part approved. {who} has been told. Dispatch it when it is ready.', { no: r.docNo, who: toName }) : tf('{no} approved. {who} has been told. Dispatch it when it is ready.', { no: r.docNo, who: toName })).then(r => { if (r) done() })}>{tx('Approve')}</Btn>
      <Btn onClick={done}>{tx('Cancel')}</Btn></>}>
      <p className="small muted">{tf('{who} asks for this stock{by}. Approve the quantities you can send; for any line you cut, say why.', { who: toName, by: t.neededBy ? ` ${tf('by {date}', { date: fmtDate(t.neededBy) })}` : '' })}{t.reason ? <> · <b>{t.reason}</b></> : null}</p>
      <div className="dt-scroll"><table className="dt dt-stack" data-testid="trq-approve-lines"><thead><tr><th>{tx('Item')}</th><ItemHeads /><th className="num">{tx('Asked')}</th><th className="num">{tf('{wh} available', { wh: fromName.replace(' Warehouse', '') })}</th><th className="num">{tx('Approve')}</th><th>{tx('Why less')}</th></tr></thead>
        <tbody>{approveLines.map(l => {
          const it = idx.items.get(l.sku), a = src?.get(l.sku)
          return <tr key={l.lineNo}><td className="nm-cell"><b>{l.sku}</b> <span className="muted small">{it?.name}</span></td><ItemCols sku={l.sku} desc={l.desc} /><td className="num">{fmtQty(l.asked)}</td>
            <td className={a !== undefined && a < l.qty ? 'num neg' : 'num'} data-testid={`trq-src-${l.sku}`}>{src ? fmtQty(a ?? 0) : '…'}</td>
            <td className="num"><QtyInput it={it} max={l.asked} value={l.qty} label={tf('Approve quantity for {sku}', { sku: l.sku })} testid={`trq-qty-${l.sku}`} onChange={n => setQty(q => ({ ...q, [l.lineNo]: n }))} /></td>
            <td>{l.qty < l.asked ? <input value={why[l.lineNo] ?? ''} maxLength={200} onChange={e => setWhy(w => ({ ...w, [l.lineNo]: e.target.value }))} placeholder={tx('Reason for the cut')} data-testid={`trq-why-${l.sku}`} /> : <span className="muted small">{tx('In full')}</span>}</td></tr>
        })}</tbody></table></div>
      <p className="small muted" style={{ marginTop: 8 }}>
        <button type="button" className="link" data-testid="trq-all-full" onClick={() => setQty({})}>{tx('Approve all in full')}</button>
        {' · '}<button type="button" className="link" data-testid="trq-all-avail" onClick={() => setQty(Object.fromEntries(approveLines.map(l => [l.lineNo, Math.max(0, Math.min(l.asked, src?.get(l.sku) ?? l.asked))])))}>{tx('Approve what is available')}</button>
      </p>
      {approveWhy && <p className="small neg" role="status" data-testid="trq-approve-why">{approveWhy}</p>}
    </Modal>}

    {ask === 'dispatch' && <Modal title={tf('Dispatch {no}', { no: t.no })} onClose={done} testid="trq-dispatch-popup" actions={<>
      <Btn variant="primary" icon={<Truck size={16} />} disabled={busy} data-testid="trq-dispatch-save"
        onClick={() => void serverAct(() => dispatchTransferOnServer(t.id, { vehicle: vehicle.trim(), driver: driver.trim() }), r => tf('{no} dispatched. {from} reduced; stock is in transit to {to}. Print the dispatch note for the driver.', { no: r.docNo, from: fromName, to: toName })).then(r => { if (r) done() })}>{tx('Dispatch')}</Btn>
      <Btn onClick={done}>{tx('Cancel')}</Btn></>}>
      <p className="small muted">{tf('The approved quantities leave {from} now and are in transit until {to} receives them.', { from: fromName, to: toName })}</p>
      <div className="form-grid">
        <Field label={tx('Vehicle')}><input value={vehicle} onChange={e => setVehicle(e.target.value)} maxLength={60} placeholder={tx('For example: Truck SHJ 4471')} data-testid="trq-vehicle" /></Field>
        <Field label={tx('Driver')}><input value={driver} onChange={e => setDriver(e.target.value)} maxLength={80} data-testid="trq-driver" /></Field>
      </div>
      <ul className="small" data-testid="trq-dispatch-lines">{t.lines.filter(l => l.qty > 0).map(l => <li key={l.sku}><b>{fmtQty(l.qty)}</b> × {l.sku} {idx.items.get(l.sku)?.name}<ItemFacts sku={l.sku} desc={l.desc} /></li>)}</ul>
    </Modal>}

    {(ask === 'reject' || ask === 'refuse' || ask === 'return' || ask === 'write_off') && <Modal title={ask === 'reject' ? tf('Reject request {no}', { no: t.no }) : ask === 'refuse' ? tf('Refuse transfer {no}', { no: t.no }) : ask === 'return' ? tf('Take back short goods on {no}', { no: t.no }) : tf('Write off short goods on {no}', { no: t.no })}
      onClose={done} testid="trq-reason-popup" actions={<>
        <Btn variant={ask === 'return' ? 'primary' : 'danger'} disabled={busy || reason.trim().length < 3} data-testid="trq-reason-save" onClick={() => {
          const run = ask === 'reject' ? () => rejectTransferOnServer(t.id, reason.trim()) : ask === 'refuse' ? () => refuseTransferOnServer(t.id, reason.trim()) : () => settleTransferOnServer(t.id, ask === 'return' ? 'return' : 'write-off', reason.trim())
          const msg = ask === 'reject' ? tf('{no} rejected. {who} has been told why.', { no: t.no, who: toName }) : ask === 'refuse' ? tf('{no} refused. The goods are back in {wh}.', { no: t.no, wh: fromName })
            : ask === 'return' ? tf('Short goods on {no} are back in {wh}.', { no: t.no, wh: fromName }) : tf('Short goods on {no} written off as a stock loss.', { no: t.no })
          void serverAct(run, msg).then(r => { if (r) done() })
        }}>{ask === 'reject' ? tx('Reject') : ask === 'refuse' ? tx('Refuse transfer') : ask === 'return' ? tx('Take back') : tx('Write off')}</Btn>
        <Btn onClick={done}>{tx('Cancel')}</Btn></>}>
      {(ask === 'return' || ask === 'write_off') && <p className="small muted" data-testid="trq-settle-qty">{tf('{n} unit(s) reported short or damaged are still in transit.', { n: fmtQty(settleLeft) })} {ask === 'return' ? tf('They come back into {wh} at the cost they left at.', { wh: fromName }) : tx('Their value is booked as a stock loss.')}</p>}
      {ask === 'refuse' && <p className="small muted">{tf('Everything on this transfer goes back to {wh}. Use this only when none of it was received.', { wh: fromName })}</p>}
      <Field label={ask === 'reject' ? tx('Why is it rejected?') : ask === 'refuse' ? tx('Why is it refused?') : tx('Reason')} required wide hint={tx('The other branch sees this on the transfer.')}>
        <textarea rows={3} value={reason} maxLength={300} onChange={e => setReason(e.target.value)} data-testid="trq-reason-text" />
      </Field>
    </Modal>}
  </>, document.body)
}

/** Transfer requests waiting for this user's branch to decide: on Approvals and on Home, each one a click from its popup. */
export function TransferRequestsWaiting({ compact }: { compact?: boolean }) {
  const { idx, openDrawer, server } = useApp()
  const rows = !server ? [] : idx.data.transfers.filter(t => t.actions?.includes('approve'))
  const pages = usePages(rows, 'Transfer requests')
  if (!rows.length) return null
  const name = (wh: string, n?: string) => idx.whs.get(wh)?.name ?? n ?? wh
  return (
    <div className={compact ? 'callout trq-waiting' : 'card trq-waiting'} style={compact ? { margin: '12px 0' } : { padding: 14, marginBottom: 14 }} data-testid={compact ? 'home-trq-waiting' : 'appr-trq-waiting'}>
      <b>{tf('{n} transfer request(s) waiting for your approval', { n: rows.length })}</b>
      <ul className="small" style={{ margin: '6px 0 0', paddingInlineStart: 18 }}>
        {(compact ? rows.slice(0, 3) : pages.rows).map(t => <li key={t.id}>
          <button type="button" className="link" onClick={() => openDrawer({ kind: 'transfer', id: t.id })} data-testid={`trq-open-${t.no}`}><b>{t.no}</b></button>
          {' · '}{tf('{to} asks {from}', { to: name(t.toWh, t.toName), from: name(t.fromWh, t.fromName) })}{' · '}{t.lines.map(l => `${fmtQty(l.requested ?? l.qty)} × ${l.sku}`).join(', ')}
          {t.neededBy ? ` · ${tf('needed by {date}', { date: fmtDate(t.neededBy) })}` : ''}{t.reason ? ` · ${t.reason}` : ''}
        </li>)}
      </ul>
      {!compact && pages.pager}
    </div>
  )
}
