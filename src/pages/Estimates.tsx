import { t as tx } from '../lib/i18n'
import { ItemCols, ItemHeads } from '../components/ItemFacts'
import { SlideSide, useSlide } from '../components/Slide'
import { ss } from '../lib/tenants'
import { ItemOptions } from '../components/LazyOptions'
import { useEffect, useMemo, useState } from 'react'
import { MasterSelect, WrapSelect } from '../components/MasterSelect'
import { Plus, Calculator, Send, CheckCircle2, Copy, Trophy, XCircle, Printer, Trash2, Package, Pencil } from 'lucide-react'
import { useApp } from '../lib/store'
import { TRADES, UNITS, CREW_RATES, estimateTotals, takeOff, bestOption, createEstimate, addLine, removeLine, setTerms, addBid, chooseSub, submitEstimate, approveEstimate, markSent, reviseEstimate, winEstimate, loseEstimate, type Estimate, type Trade } from '../lib/estimate'
import { paperParty, paperSeller, printView } from '../lib/printDoc'
import type { Paper } from '../lib/customerPaper'
import { suggestRates } from '../lib/ai'
import { DrawingTakeoff } from './AiTools'
import { AiBadge, takeFocus } from '../components/AiBadge'
import { DataTable, type Row } from '../components/DataTable'
import { Btn, PageHeader, Section, Field, StatusBadge, EmptyState, FormCtl } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { addDays, fmtAED, fmtAEDShort, fmtDate, fmtNum, today, cx, showForm } from '../lib/util'
import { estimateOnServer, estimateEditOnServer, saveEstimateOnServer, estimateStepOnServer, type SEstimate } from '../lib/server'
import { PostingError } from '../lib/engine'
import { costRestricted } from '../lib/costAccess'
import type { Data } from '../lib/types'
import { tf, tAttr } from '../lib/i18n'


export function EstimatesPage() {
  const { idx, act, user, busy, can, server, serverAct, prefs } = useApp()
  const d = idx.data
  const list = [...(d.estimates ?? [])].filter(e => e.status !== 'Superseded').sort((a, b) => b.date.localeCompare(a.date))
  const [sel, setSel] = useState<string | null>(list[0]?.id ?? null)
  const [nw, setNw] = useState<{ customerId: string; title: string; trade: Trade; site: string } | null>(null)
  /** Edit: the draft the form was opened on. */
  const [ed, setEd] = useState<Estimate | null>(null)
  const blank = () => ed ? { customerId: ed.customerId, title: ed.title, trade: ed.trade, site: ed.site } : { customerId: '', title: '', trade: 'mep' as Trade, site: '' }
  const close = () => { setNw(null); setEd(null) }
  const startEdit = (x: Estimate) => { setEd(x); setNw({ customerId: x.customerId, title: x.title, trade: x.trade, site: x.site }); showForm('est-form') }
  const cust = (id: string) => d.customers.find(c => c.id === id)?.name ?? id
  const open = list.filter(e => ['Draft', 'Submitted', 'Approved', 'Sent'].includes(e.status))
  const pipe = open.reduce((s, e) => s + estimateTotals(e).sell, 0)
  const decided = list.filter(e => e.status === 'Won' || e.status === 'Lost')
  const won = decided.filter(e => e.status === 'Won')
  const rows: Row[] = list.map(e => { const t = estimateTotals(e); return { _id: e.id, no: `${e.no}${e.rev ? ` rev ${e.rev}` : ''}`, date: e.date, cust: cust(e.customerId), title: e.title, trade: TRADES.find(x => x.id === e.trade)?.label ?? e.trade, sell: t.sell, margin: t.marginPct / 100, status: e.status } })
  // arriving from the AI highlights: open a draft for the drawing take-off, or start one
  useEffect(() => {
    let f: string | null = null; try { f = ss.get('qanat-focus') } catch { /* private mode */ }
    if (f === 'ai-takeoff') {
      const dr = list.find(e => e.status === 'Draft')
      if (dr) setSel(dr.id)
      else if (can('projects', 'create')) { try { ss.set('qanat-focus', 'est-form') } catch { /* ignore */ } setNw({ customerId: '', title: 'Villa electrical works from drawing E-101', trade: 'mep', site: '' }) }
    }
    takeFocus()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const create = () => {
    if (!nw) return
    if (ed) { void serverAct(() => estimateEditOnServer(ed, nw), r => tf('{name} saved.', { name: r.no })).then(r => { if (r) close() }); return }
    if (server) { void serverAct(() => estimateOnServer({ ...nw, ...(prefs.branch !== 'all' ? { branchId: prefs.branch } : {}) }), 'Estimate started: add the BOQ.').then(r => { if (r) { setSel(r.id); setNw(null) } }); return }
    let id = ''; if (act(dd => { id = createEstimate(dd, nw, user.id).id }, 'Estimate started: add the BOQ.')) { setSel(id); setNw(null) }
  }
  const e = (d.estimates ?? []).find(x => x.id === sel)
  return (
    <div>
      <PageHeader title="Estimates & Bills of Quantities (BOQ)" subtitle={<span className="muted">Price a job from its bill of quantities: material with wastage, labour hours by trade, equipment, or a subcontractor's rate; then overheads, contingency and markup. On award the estimate becomes the project budget.</span>}
        actions={can('projects', 'create') && !nw ? <Btn variant="primary" icon={<Plus size={16} />} onClick={() => setNw({ customerId: '', title: '', trade: 'mep', site: '' })} data-testid="est-new">New estimate</Btn> : undefined} />
      <div className="kpis kpis-4">
        <Kpi icon={<Calculator size={18} />} label="Open estimates" value={String(open.length)} sub={`${open.filter(x => x.status === 'Submitted').length} waiting for approval`} />
        <Kpi icon={<Send size={18} />} label="Value in play" value={fmtAEDShort(pipe)} sub="draft to sent, at selling price" />
        <Kpi icon={<Trophy size={18} />} label="Win rate" value={decided.length ? `${Math.round(won.length / decided.length * 100)}%` : '—'} sub={`${won.length} won of ${decided.length} decided`} />
        <Kpi icon={<CheckCircle2 size={18} />} label="Average margin" value={list.length ? `${Math.round(list.reduce((s, x) => s + estimateTotals(x).marginPct, 0) / list.length * 10) / 10}%` : '—'} sub={`minimum ${d.company.approvals?.minMarginPct ?? 15}% before owner approval`} />
      </div>
      {nw && <Section title={ed ? tf('Edit {name}', { name: ed.no }) : 'New estimate'}>
        <div className="form-grid" id="est-form" data-testid="est-form">
          <Field label="Customer"><MasterSelect kind="customer" value={nw.customerId} onChange={v => setNw({ ...nw, customerId: v })} testid="estf-customer"><option value="">{tx('Choose…')}</option>{d.customers.filter(c => !c.internal || c.id === ed?.customerId).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</MasterSelect></Field>
          <Field label="Job"><input value={nw.title} onChange={x => setNw({ ...nw, title: x.target.value })} placeholder={tAttr('e.g. Warehouse lighting upgrade')} data-testid="estf-title" /></Field>
          <Field label="Trade" hint={ed?.lines.length ? 'Its BOQ lines are under the sections of this trade, so it stays.' : undefined}><select value={nw.trade} disabled={!!ed?.lines.length} onChange={x => setNw({ ...nw, trade: x.target.value as Trade })} data-testid="estf-trade">{TRADES.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}</select></Field>
          <Field label="Site"><input value={nw.site} onChange={x => setNw({ ...nw, site: x.target.value })} /></Field>
        </div>
        <div className="inline-form"><Btn variant="primary" disabled={busy} onClick={create} data-testid="estf-save">{ed ? 'Save changes' : 'Start estimate'}</Btn><FormCtl dirty={JSON.stringify(nw) !== JSON.stringify(blank())} onReset={() => setNw(blank())} /><Btn onClick={close}>Cancel</Btn></div>
      </Section>}
      <Section title="Estimates">
        <DataTable compact cols={[{ key: 'no', label: 'Estimate' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'cust', label: 'Customer' }, { key: 'title', label: 'Job' }, { key: 'trade', label: 'Trade' }, { key: 'sell', label: 'Price', type: 'aed' }, { key: 'margin', label: 'Margin %', type: 'pct' }, { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }]}
          rows={rows} onRowClick={r => { if (ed) close(); setSel(String(r._id)) }} highlight={r => r._id === sel} empty="No estimates yet." />
      </Section>
      {e ? <EstimateDetail e={e} onSelect={id => { close(); setSel(id) }} onEdit={ed ? undefined : () => startEdit(e)} onDeleted={() => { close(); setSel('') }} key={e.id} /> : <EmptyState title="Choose an estimate" />}
    </div>
  )
}

function EstimateDetail({ e, onSelect, onEdit, onDeleted }: { e: Estimate; onSelect: (id: string) => void; onDeleted: () => void; /** its form is not already open */ onEdit?: () => void }) {
  const sum = useSlide('profix.estimates.sum')
  const { idx, act, user, busy, openDrawer, server, serverAct, toast, can } = useApp()
  const d = idx.data
  /** A change to the draft: on the local data in the demo; on the server, made on a copy and the draft saved whole. */
  const edit = async (fn: (dd: Data) => unknown, ok?: string): Promise<boolean> => {
    if (!server) return act(dd => { fn(dd) }, ok)
    const tmp: Data = { ...d, estimates: [structuredClone(e)], audit: [] }
    try { fn(tmp) } catch (x) { if (x instanceof PostingError) { toast('err', x.message); return false } throw x }
    return (await serverAct(() => saveEstimateOnServer(tmp.estimates![0]!), ok)) !== undefined
  }
  /** A step of the workflow: the local function in the demo, the server's step otherwise. */
  const stepTo = async (local: (dd: Data) => unknown, step: Parameters<typeof estimateStepOnServer>[1], body: object, ok: string | ((r: SEstimate) => string)) => server
    ? (await serverAct(() => estimateStepOnServer(e.id, step, body), ok)) ?? null
    : (act(dd => { local(dd) }, typeof ok === 'string' ? ok : undefined) ? true : null)
  const t = useMemo(() => estimateTotals(e), [e, idx])
  const mto = takeOff(d, e)
  // on the server the draft is edited only by roles that may save it (the demo keeps its own checks)
  const draft = e.status === 'Draft' && (!server || can('projects', 'create'))
  const sections = TRADES.find(x => x.id === e.trade)?.sections ?? ['General']
  const blank = { section: sections[0], description: '', unit: 'm', qty: '', sku: '', matRate: '', wastage: '5', labourHrs: '', crew: Object.keys(CREW_RATES)[0], equipHrs: '0', equipRate: '0' }
  const [ln, setLn] = useState(blank)
  const [bid, setBid] = useState<{ lineId: string; supplierId: string; rate: string } | null>(null)
  const [win, setWin] = useState<{ po: string; start: string; end: string } | null>(null)
  const [lost, setLost] = useState<string | null>(null)
  const item = d.items.find(i => i.sku === ln.sku)
  const min = d.company.approvals?.minMarginPct ?? 15
  const add = () => { void edit(dd => addLine(dd, e.id, { section: ln.section, description: ln.description, unit: ln.unit, qty: Number(ln.qty), sku: ln.sku || undefined, matPer: 1, matRate: Number(ln.matRate || item?.cost || 0), wastage: Number(ln.wastage || 0), labourHrs: Number(ln.labourHrs || 0), crew: ln.crew, equipHrs: Number(ln.equipHrs || 0), equipRate: Number(ln.equipRate || 0) }, user.id), 'BOQ line added.').then(done => { if (done) setLn({ ...blank, section: ln.section }) }) }
  // the proposal on the same page as every customer document (25 Dec): the priced lines under their sections
  const proposal = () => printView(d, { customerId: e.customerId, file: e.no, make: (x): Paper => {
    const cur = x.company.currency || 'AED'
    return { kind: 'proposal', title: ['Commercial Proposal', 'عرض تجاري'], no: `${e.no} rev ${e.rev}`, seller: paperSeller(x), party: paperParty(x.customers.find(c => c.id === e.customerId), 'Customer'),
      facts: [{ label: 'Date', value: fmtDate(e.date) }, { label: 'Valid for', value: `${e.validDays} days` }, { label: 'Project', value: e.title }, { label: 'Site', value: e.site }, { label: 'Material supply', value: e.supply === 'foc' ? 'Free issue by the client' : 'Turnkey, by us' }],
      summary: { label: 'Total before VAT', value: `${cur} ${fmtNum(t.sell)}` },
      cols: [{ key: 'item', label: 'Item' }, { key: 'unit', label: 'Unit', optional: true }, { key: 'qty', label: 'Qty', num: true }, { key: 'rate', label: 'Rate', num: true }, { key: 'amount', label: `Amount (${cur})`, num: true }],
      rows: t.bySection.flatMap(s => [{ section: s.section, cells: {} }, ...t.rows.filter(r => r.l.section === s.section).map(r => ({ cells: { item: r.l.description, unit: r.l.unit, qty: fmtNum(r.l.qty), rate: fmtNum(r.sellRate), amount: fmtNum(r.sellTotal) } }))]),
      totals: [{ label: 'Total before VAT', value: `${cur} ${fmtNum(t.sell)}`, strong: true, id: 'paper-total' }],
      message: 'Prices exclude VAT. Payment against monthly progress valuations; 10% retention released on handover.', signatures: [{ label: 'Prepared by' }, { label: 'Authorised signatory', image: true }, { label: 'Accepted by the client' }] } } })
  return (
    <Section className="est-detail" del={{ type: 'estimate', id: e.id, onDeleted }} edit={draft && server && onEdit && <Btn icon={<Pencil size={15} />} disabled={busy} onClick={onEdit} data-testid="est-edit">Edit</Btn>} title={<span>{e.no} rev {e.rev} · {e.title} <StatusBadge status={e.status} /></span>}
      actions={<span className="inline-form">
        {draft && <Btn perm={['projects', 'create']} disabled={busy} onClick={() => void stepTo(dd => submitEstimate(dd, e.id, user.id), 'submit', {}, 'Submitted for approval.')} data-testid="est-submit" icon={<Send size={15} />}>Submit</Btn>}
        {e.status === 'Submitted' && <Btn perm={['projects', 'post']} variant="primary" disabled={busy} onClick={() => void stepTo(dd => approveEstimate(dd, e.id, user.id), 'approve', {}, 'Estimate approved.')} data-testid="est-approve" icon={<CheckCircle2 size={15} />}>Approve</Btn>}
        {e.status === 'Approved' && <Btn perm={['projects', 'create']} variant="primary" disabled={busy} onClick={() => { proposal(); void stepTo(dd => markSent(dd, e.id, user.id), 'send', {}, 'Proposal opened and marked as sent.') }} data-testid="est-send" icon={<Printer size={15} />}>Preview and send proposal</Btn>}
        {e.status === 'Sent' && <><Btn perm={['projects', 'create']} variant="primary" onClick={() => setWin({ po: '', start: today(), end: addDays(today(), 60) })} data-testid="est-win" icon={<Trophy size={15} />}>Won</Btn><Btn perm={['projects', 'create']} onClick={() => setLost('')} icon={<XCircle size={15} />} data-testid="est-lost">Lost</Btn></>}
        {!['Won', 'Superseded', 'Draft'].includes(e.status) && <Btn perm={['projects', 'create']} disabled={busy} onClick={() => { let id = ''; void stepTo(dd => { id = reviseEstimate(dd, e.id, user.id, 'Customer comments').id }, 'revise', { note: 'Customer comments' }, 'Revision created.').then(r => { if (r) onSelect(r === true ? id : r.id) }) }} data-testid="est-revise" icon={<Copy size={15} />}>Revise</Btn>}
        {e.projectId && <Btn onClick={() => openDrawer({ kind: 'project', id: e.projectId! })} data-testid="est-open-project">Open project</Btn>}
      </span>}>
      <p className="small muted" data-testid="est-info">{d.customers.find(c => c.id === e.customerId)?.name} · {e.site} · {TRADES.find(x => x.id === e.trade)?.label}{e.lostReason ? ` · lost: ${e.lostReason}` : ''}{e.customerPo ? ` · won on ${e.customerPo}` : ''}{e.projectNo ? ` · project ${e.projectNo}` : ''}{e.mrNo ? ` · material request ${e.mrNo}` : ''}</p>
      {win && <div className="inline-form est-win" data-testid="est-win-form">
        <input value={win.po} onChange={x => setWin({ ...win, po: x.target.value })} placeholder={tAttr('Customer PO / LOA no.')} aria-label={tAttr('Customer PO')} data-testid="estw-po" />
        <label className="small">Start <input type="date" value={win.start} onChange={x => setWin({ ...win, start: x.target.value })} /></label>
        <label className="small">Finish <input type="date" value={win.end} onChange={x => setWin({ ...win, end: x.target.value })} /></label>
        <Btn variant="primary" disabled={busy} onClick={() => void stepTo(dd => winEstimate(dd, e.id, { start: win.start, end: win.end, customerPo: win.po }, user.id), 'win', { customerPo: win.po, start: win.start, end: win.end },
          server ? e2 => e2.mrNo ? tf('Won: project {no} created with the estimate as its budget, and material request {mr} for what is short.', { no: e2.projectNo ?? '', mr: e2.mrNo }) : tf('Won: project {no} created with the estimate as its budget.', { no: e2.projectNo ?? '' }) : 'Won: project created with the estimate as its budget.').then(r => { if (r) setWin(null) })} data-testid="estw-save">Create project</Btn>
      </div>}
      {lost !== null && <div className="inline-form"><input value={lost} onChange={x => setLost(x.target.value)} placeholder={tAttr('Why was it lost? e.g. price, programme')} aria-label={tAttr('Reason')} /><Btn variant="danger" onClick={() => void stepTo(dd => loseEstimate(dd, e.id, lost, user.id), 'lose', { reason: lost }, 'Marked as lost.').then(r => { if (r) setLost(null) })} data-testid="est-lost-save">Mark lost</Btn></div>}
      {e.status === 'Submitted' && t.marginPct < min && <p className="warn-text small" data-testid="est-margin-warn">Margin {t.marginPct}% is under the {min}% minimum: only the owner can approve.</p>}

      <div className={cx('est-grid', sum.off && 'est-sum-off')}>
        <div>
          <div className="est-terms">
            {([['overheadPct', 'Overheads %'], ['contingencyPct', 'Contingency %'], ['markupPct', 'Markup %']] as const).map(([k, label]) =>
              <label key={k} className="small">{label}{server
                ? <input key={`${k}-${e.version}`} type="number" min={0} defaultValue={e[k]} disabled={!draft} onBlur={x => { if (Number(x.target.value) !== e[k]) void edit(dd => setTerms(dd, e.id, { [k]: Number(x.target.value) })) }} data-testid={`est-${k}`} />
                : <input type="number" min={0} value={e[k]} disabled={!draft} onChange={x => void edit(dd => setTerms(dd, e.id, { [k]: Number(x.target.value) }))} data-testid={`est-${k}`} />}</label>)}
            <label className="small">Material<select value={e.supply} disabled={!draft} onChange={x => void edit(dd => setTerms(dd, e.id, { supply: x.target.value as Estimate['supply'] }))} data-testid="est-supply"><option value="turnkey">Turnkey (we supply)</option><option value="foc">Free issue by client</option></select></label>
          </div>
          <div className="table-wrap" data-testid="est-boq">
            <table className="dt compact est-boq">
              <thead><tr><th>BOQ item</th><ItemHeads /><th>Unit</th><th className="num">Qty</th><th className="num">Material</th><th className="num">Labour</th><th className="num">Plant</th><th>Subcontract</th><th className="num">Cost</th><th className="num">Rate</th><th className="num">Amount</th>{draft && <th />}</tr></thead>
              <tbody>
                {t.bySection.map(s => [<tr key={s.section} className="est-sec"><td colSpan={9}>{s.section}</td><td className="num">{fmtNum(s.cost)}</td><td /><td className="num">{fmtNum(s.sell)}</td>{draft && <td />}</tr>,
                  ...t.rows.filter(r => r.l.section === s.section).map(r => { const b = bestOption(r.l, e.supply)
                    return <tr key={r.l.id}>
                      <td>{r.l.description}{r.l.sku && <span className="muted small"> · {r.l.sku}</span>}</td>{r.l.sku ? <ItemCols sku={r.l.sku} /> : <><td className="lc-brand" /><td className="lc-desc" /></>}<td>{r.l.unit}</td><td className="num">{fmtNum(r.l.qty)}</td>
                      <td className="num">{fmtNum(r.c.material)}</td><td className="num">{fmtNum(r.c.labour)}</td><td className="num">{fmtNum(r.c.equipment)}</td>
                      <td className="small">{(r.l.bids ?? []).length ? <WrapSelect value={r.l.subcontract ?? ''} disabled={!draft} onChange={x => void edit(dd => chooseSub(dd, e.id, r.l.id, x.target.value || undefined))} aria-label={`Who does ${r.l.description}`} data-testid={`est-sub-${r.l.id}`}>
                          <option value="">Self: {fmtNum(b.self)}</option>{r.l.bids!.map(bd => <option key={bd.supplierId} value={bd.supplierId}>{d.suppliers.find(s2 => s2.id === bd.supplierId)?.name.split(' ').slice(0, 2).join(' ')}: {fmtNum(bd.rate * r.l.qty)}</option>)}</WrapSelect> : null}
                        {draft && <button className="link small" onClick={() => setBid({ lineId: r.l.id, supplierId: '', rate: '' })} data-testid={`est-bid-${r.l.id}`}>+ bid</button>}</td>
                      <td className="num">{fmtNum(r.c.direct)}</td><td className="num">{fmtNum(r.sellRate)}</td><td className="num">{fmtNum(r.sellTotal)}</td>
                      {draft && <td><button className="icon-btn" onClick={() => void edit(dd => removeLine(dd, e.id, r.l.id))} aria-label={`Remove ${r.l.description}`}><Trash2 size={14} /></button></td>}
                    </tr> })])}
              </tbody>
            </table>
          </div>
          {bid && <div className="inline-form est-bidform" data-testid="est-bid-form">
            <MasterSelect kind="supplier" value={bid.supplierId} onChange={v => setBid({ ...bid, supplierId: v })} aria-label="Subcontractor" testid="estb-supplier"><option value="">{tx('Subcontractor…')}</option>{d.suppliers.filter(s => !s.internal).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</MasterSelect>
            <input type="number" value={bid.rate} onChange={x => setBid({ ...bid, rate: x.target.value })} placeholder={tAttr('Rate per unit')} aria-label={tAttr('Rate')} data-testid="estb-rate" />
            <Btn variant="primary" onClick={() => void edit(dd => addBid(dd, e.id, bid.lineId, { supplierId: bid.supplierId, rate: Number(bid.rate) }), 'Bid recorded.').then(done => { if (done) setBid(null) })} data-testid="estb-save">Add bid</Btn><Btn onClick={() => setBid(null)}>Cancel</Btn>
          </div>}
          {draft && <div className="est-add" data-testid="est-add">
            <select value={ln.section} onChange={x => setLn({ ...ln, section: x.target.value })} aria-label={tAttr('Section')}>{sections.map(s => <option key={s}>{s}</option>)}</select>
            <input value={ln.description} onChange={x => setLn({ ...ln, description: x.target.value })} placeholder={tAttr('BOQ item description')} aria-label={tAttr('Description')} data-testid="estl-desc" />
            <select value={ln.unit} onChange={x => setLn({ ...ln, unit: x.target.value })} aria-label={tAttr('Unit')}>{UNITS.map(u => <option key={u}>{u}</option>)}</select>
            <input type="number" value={ln.qty} onChange={x => setLn({ ...ln, qty: x.target.value })} placeholder="Qty" aria-label={tAttr('Quantity')} data-testid="estl-qty" />
            <MasterSelect kind="item" value={ln.sku} onChange={v => setLn({ ...ln, sku: v, matRate: '' })} aria-label="Stock item" testid="estl-sku"><option value="">{tx('Material not stocked')}</option><ItemOptions items={d.items} value={ln.sku} format="sku" /></MasterSelect>
            <input type="number" value={ln.matRate} onChange={x => setLn({ ...ln, matRate: x.target.value })} placeholder={!item ? 'Material / unit' : costRestricted(d) ? 'From the item list' : `Cost ${item.cost}`} aria-label={tAttr('Material cost per unit')} data-testid="estl-mat" />
            <input type="number" value={ln.wastage} onChange={x => setLn({ ...ln, wastage: x.target.value })} placeholder={tAttr('Waste %')} aria-label={tAttr('Wastage percent')} />
            <input type="number" value={ln.labourHrs} onChange={x => setLn({ ...ln, labourHrs: x.target.value })} placeholder={tAttr('Hrs / unit')} aria-label={tAttr('Labour hours per unit')} data-testid="estl-hrs" />
            <select value={ln.crew} onChange={x => setLn({ ...ln, crew: x.target.value })} aria-label={tAttr('Trade')}>{Object.entries(CREW_RATES).map(([k, v]) => <option key={k} value={k}>{k} {v}/h</option>)}</select>
            <Btn variant="primary" icon={<Plus size={15} />} disabled={busy} onClick={add} data-testid="estl-add">Add</Btn>
            {ln.description.trim().length > 3 && (() => { const sg = suggestRates(d, ln.description, ln.unit).filter(x => x.score >= 0.3); return sg.length ? <div className="est-suggest" data-testid="est-suggest"><AiBadge /> From past estimates: {sg.map((x, i) =>
              <button key={i} className="link small" onClick={() => setLn({ ...ln, unit: x.unit, matRate: String(x.matRate), labourHrs: String(x.labourHrs), crew: x.crew })} data-testid={`est-use-${i}`}>{x.description} ({x.est}): material {fmtNum(x.matRate)}, {x.labourHrs} h/{x.unit}</button>)}</div> : null })()}
          </div>}
          {draft && <DrawingTakeoff estimateId={e.id} save={server ? edit : undefined} />}
        </div>
        <SlideSide s={sum} end stack={1200} label="Build-up" away="Slide the build-up away" back="Slide the build-up back" testid="est-side"><aside className="est-sum" data-testid="est-summary">
          <h4>Build-up</h4>
          <dl>
            <dt>Material</dt><dd>{fmtAED(t.material)}</dd><dt>Labour ({fmtNum(t.hours)} h)</dt><dd>{fmtAED(t.labour)}</dd><dt>Plant</dt><dd>{fmtAED(t.equipment)}</dd><dt>Subcontract</dt><dd>{fmtAED(t.sub)}</dd>
            <dt className="b">Direct cost</dt><dd className="b">{fmtAED(t.direct)}</dd><dt>Overheads {e.overheadPct}%</dt><dd>{fmtAED(t.overhead)}</dd><dt>Contingency {e.contingencyPct}%</dt><dd>{fmtAED(t.contingency)}</dd>
            <dt className="b">Total cost</dt><dd className="b">{fmtAED(t.cost)}</dd><dt>Profit</dt><dd>{fmtAED(t.profit)}</dd>
            <dt className="b">Price before VAT</dt><dd className="b" data-testid="est-sell">{fmtAED(t.sell)}</dd>
            <dt>Margin</dt><dd className={cx(t.marginPct < min && 'warn-text')} data-testid="est-margin">{t.marginPct}%</dd>
          </dl>
          <h4><Package size={14} aria-hidden /> Material take-off</h4>
          {mto.length ? <ul className="est-mto">{mto.map(m => <li key={m.sku}><b>{m.sku}</b> {m.qty} <span className={cx('small', m.short ? 'warn-text' : 'muted')}>{m.short ? `${m.short} short` : 'in stock'}</span></li>)}</ul> : <p className="small muted">{e.supply === 'foc' ? 'Client supplies the materials.' : 'No stocked materials.'}</p>}
        </aside></SlideSide>
      </div>
    </Section>
  )
}
