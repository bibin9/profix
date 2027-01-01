/* Sales Commission Management › Commission Processing: work commission out, look at every sale behind it, correct it, and send it for approval. */
import { useReading } from '../../lib/useReading'
import { useMemo, useState } from 'react'
import { BadgeCheck, BadgePercent, Calculator, FileCheck2, Hourglass, Plus, SlidersHorizontal, Trash2 } from 'lucide-react'
import { useApp } from '../../lib/store'
import { com, type Earning, type Named } from '../../lib/commission'
import { fmtDate, today } from '../../lib/util'
import { t, tAttr, tCount, tf } from '../../lib/i18n'
import { useOnReportBar, usePageExport } from '../../lib/exportActions'
import { DataTable } from '../../components/DataTable'
import { Kpi } from '../../components/Kpi'
import { Btn, Field, Modal, PageHeader, Section } from '../../components/ui'
import { aed, BranchSelect, EarningPop, EarningsTable, n, PeriodPick, ReasonPop, SalesmanSelect, spanOf, useRead, waitText, type Span } from './parts'

function Adjust({ people, branches, onClose, onSaved }: { people: Named[]; branches: Named[]; onClose: () => void; onSaved: () => void }) {
  const { serverAct, busy } = useApp(), [f, setF] = useState({ userId: '', date: today(), branchId: branches[0]?.id ?? '', amount: '', reason: '', refNo: '', less: false })
  const ok = f.userId && f.date && f.branchId && n(f.amount) > 0 && f.reason.trim().length >= 3
  return <Modal help="sales:commission-processing#Correct a commission by hand" entry title="New commission adjustment" onClose={onClose} testid="ca-pop" actions={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" disabled={busy || !ok} onClick={() => void serverAct(() => com.adjust({ userId: f.userId, date: f.date, branchId: f.branchId, amount: `${f.less ? '-' : ''}${n(f.amount)}`, reason: f.reason.trim(), refNo: f.refNo.trim() }), 'Adjustment saved. It waits for approval with the rest.').then(r => { if (r) onSaved() })} data-testid="ca-save">Save</Btn></>}>
    <div className="form-grid">
      <Field label="Salesman" required><SalesmanSelect value={f.userId} onChange={userId => setF({ ...f, userId })} list={people} testid="ca-user" /></Field>
      <Field label="Branch" required><BranchSelect value={f.branchId} onChange={branchId => setF({ ...f, branchId })} list={branches} testid="ca-branch" /></Field>
      <Field label="Adjustment" helpId="commission-adjustment"><select value={f.less ? 'less' : 'more'} onChange={e => setF({ ...f, less: e.target.value === 'less' })} data-testid="ca-sign"><option value="more">{t('Add to the commission')}</option><option value="less">{t('Take off the commission')}</option></select></Field>
      <Field label="Amount (AED)" required><input inputMode="decimal" value={f.amount} onChange={e => setF({ ...f, amount: e.target.value.replace(/[^\d.]/g, '') })} data-testid="ca-amount" /></Field>
      <Field label="Date" required><input type="date" value={f.date} onChange={e => setF({ ...f, date: e.target.value })} data-testid="ca-date" /></Field>
      <Field label="Invoice or reference"><input value={f.refNo} maxLength={80} onChange={e => setF({ ...f, refNo: e.target.value })} data-testid="ca-ref" /></Field>
      <Field label="Reason" required wide><input value={f.reason} maxLength={500} onChange={e => setF({ ...f, reason: e.target.value })} data-testid="ca-reason" /></Field></div></Modal>
}
/** Two or more salesmen on one invoice, each with their share of it. */
function SharePop({ e, people, onClose, onSaved }: { e: Earning; people: Named[]; onClose: () => void; onSaved: () => void }) {
  const { serverAct, busy } = useApp(), [got] = useRead(() => com.shares(e.refId), [e.refId]), [mine, setMine] = useState<{ userId: string; percent: string }[] | null>(null), [reason, setReason] = useState('')
  const rows = mine ?? (got?.shares.length ? got.shares.map(s => ({ userId: s.userId, percent: String(n(s.percent)) })) : got ? [{ userId: got.salesmanId ?? e.sellerId, percent: '100' }] : []), sum = rows.reduce((s, r) => s + n(r.percent), 0)
  const put = (i: number, x: Partial<{ userId: string; percent: string }>) => setMine(rows.map((r, j) => j === i ? { ...r, ...x } : r)), ok = mine && sum === 100 && rows.every(r => r.userId && n(r.percent) > 0) && new Set(rows.map(r => r.userId)).size === rows.length && reason.trim().length >= 3
  return <Modal title={tf('Salesmen on {no}', { no: e.docNo })} onClose={onClose} testid="csh-pop" actions={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" disabled={busy || !ok} onClick={() => void serverAct(() => com.share(e.refId, rows.length === 1 && rows[0]!.userId === got?.salesmanId ? [] : rows, reason.trim()), 'Shares saved.').then(r => { if (r !== undefined) onSaved() })} data-testid="csh-save">Save</Btn></>}>
    {!got ? <p>{t(waitText(got, ''))}</p> : <><p className="small muted">{t('Each salesman gets this share of the sale, and earns commission on it by their own policy.')}</p>
      {rows.map((r, i) => <div key={i} className="cm-share-row"><SalesmanSelect value={r.userId} onChange={userId => put(i, { userId })} list={people} testid={`csh-user-${i}`} /><span className="cm-pct"><input inputMode="decimal" value={r.percent} onChange={x => put(i, { percent: x.target.value })} aria-label={tAttr('Share %')} data-testid={`csh-pct-${i}`} /> %</span>{rows.length > 1 && <button type="button" className="icon-btn" onClick={() => setMine(rows.filter((_, j) => j !== i))} aria-label={tAttr('Remove this share')}><Trash2 size={15} /></button>}</div>)}
      <Btn size="sm" icon={<Plus size={14} />} onClick={() => setMine([...rows, { userId: '', percent: String(Math.max(0, 100 - sum)) }])} data-testid="csh-add">Add a salesman</Btn>{sum !== 100 && <p className="cm-wrong" data-testid="csh-sum">{tf('The shares come to {n}%. They must come to 100%.', { n: sum })}</p>}
      {got.approved && <p className="small muted">{t('Commission on this invoice was approved. The difference waits for a new approval.')}</p>}
      <Field label="Reason" required><input value={reason} maxLength={500} onChange={x => setReason(x.target.value)} data-testid="csh-reason" /></Field></>}</Modal>
}
function CalcPop({ first, onClose, onDone }: { first: Span; onClose: () => void; onDone: () => void }) {
  const { serverAct, busy } = useApp(), [span, setSpan] = useState(first), [got] = useRead(() => com.preview(span), [span.from, span.to])
  return <Modal help="sales:commission-processing#Work commission out" entry title="Work commission out" onClose={onClose} testid="cc-pop" actions={<><Btn variant="primary" disabled={busy || !got} onClick={() => void serverAct(() => com.calculate(span), r => r.changed ? tf('{n} changed.', { n: tCount(r.changed, 'commission row', 'commission rows') }) : 'Worked out. Nothing changed.').then(r => { if (r) onDone() })} data-testid="cc-ok">Save the figures</Btn><Btn onClick={onClose}>Cancel</Btn></>}>
    <div className="cm-bar"><PeriodPick span={span} onChange={setSpan} testid="cc-period" /></div>
    <p className="small muted">{t('This is a preview. Nothing changes until you save the figures. Approved commission is never changed.')}</p>
    <div data-testid="cc-preview"><DataTable compact cols={[{ key: 'who', label: 'Salesman' }, { key: 'sales', label: 'Documents', type: 'num', total: true }, { key: 'before', label: 'Commission now', type: 'aed', total: true }, { key: 'after', label: 'Commission after', type: 'aed', total: true }, { key: 'diff', label: 'Difference', type: 'aed', total: true }, { key: 'released', label: 'Released', type: 'aed', total: true }]}
      rows={(got?.rows ?? []).map(r => ({ _id: r.userId, who: r.salesman, sales: r.sales, before: n(r.before), after: n(r.calculated), diff: n(r.calculated) - n(r.before), released: n(r.released) }))} empty={t(waitText(got, 'No sale in this period earns commission.'))} /></div>
    {!!got?.skipped.length && <details data-testid="cc-skipped"><summary>{tf('{n} sales earn nothing, and why', { n: got.skipped.length })}</summary><DataTable compact cols={[{ key: 'no', label: 'Document' }, { key: 'who', label: 'Salesman' }, { key: 'why', label: 'Why', wrap: true }]} rows={got.skipped.map((s, i) => ({ _id: String(i), no: s.no, who: s.salesman, why: s.why }))} /></details>}
  </Modal>
}
const READY = ['Ready for approval', 'Change to approve']
function SheetPop({ rows, span, onClose, onDone }: { rows: Earning[]; span: Span; onClose: () => void; onDone: () => void }) {
  const { serverAct, busy } = useApp(), people = useMemo(() => { const m = new Map<string, { name: string; amount: number; sales: number }>(); for (const e of rows.filter(x => READY.includes(x.approval))) { const o = m.get(e.userId) ?? { name: e.salesman, amount: 0, sales: 0 }; o.amount += n(e.released) - n(e.approved); o.sales++; m.set(e.userId, o) } return [...m] }, [rows])
  const [off, setOff] = useState<string[]>([]), [note, setNote] = useState(''), chosen = people.filter(([id]) => !off.includes(id))
  return <Modal help="sales:commission-processing#Send commission for approval" title="Prepare commission sheets" onClose={onClose} testid="cg-pop" actions={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" disabled={busy || !chosen.length} onClick={() => void serverAct(() => com.prepare({ userIds: chosen.map(([id]) => id), from: span.from, to: span.to, note }), r => tf('Saved as draft: {n}. Submit in Commission Approvals.', { n: tCount(r.sheets.length, 'commission sheet', 'commission sheets') })).then(r => { if (r) onDone() })} data-testid="cg-ok">Save</Btn></>}>
    <p className="small muted">{t('One sheet for each salesman, with everything released and not approved yet. Each is saved as a draft.')}</p>
    {people.map(([id, p]) => <label key={id} className="check cm-person"><input type="checkbox" checked={!off.includes(id)} onChange={e => setOff(e.target.checked ? off.filter(x => x !== id) : [...off, id])} data-testid={`cg-${id}`} /> <span>{p.name}</span> <b>{aed(p.amount)}</b> <span className="small muted">{tCount(p.sales, 'sale', 'sales')}</span></label>)}
    <Field label="Note"><input value={note} maxLength={500} onChange={e => setNote(e.target.value)} data-testid="cg-note" /></Field></Modal>
}
type Pop = 'calc' | 'adjust' | 'sheets' | { e: Earning; k: 'view' | 'share' | 'again' | 'remove' }
export function CommissionProcessing() {
  const onBar = useOnReportBar(), { idx, serverAct, busy, navigate } = useApp()
  const [span, setSpan] = useState(spanOf('This month')), [who, setWho] = useState(''), [state, setState] = useState(''), [pop, setPop] = useState<Pop | null>(null)
  const [got, reload] = useRead(() => com.processing({ from: span.from, to: span.to, userId: who }), [span.from, span.to, who, idx.data]), r = got?.rights, all = got?.rows ?? [], rows = all.filter(e => !state || e.approval === state || e.eligibility === state), ready = all.filter(e => READY.includes(e.approval) && (r?.approve || e.userId !== got?.me || got?.admin))
  useReading(got === undefined)
  const sum = (f: (e: Earning) => number) => aed(all.reduce((s, e) => s + f(e), 0)), done = () => { setPop(null); void reload() }, exportBtn = usePageExport({ allow: !!r?.export, onBar, testid: 'cx-export' }), run = got?.runs[0]
  const states = [...new Set(all.flatMap(e => [e.eligibility, e.approval]))].filter(s => s !== 'Nothing due').sort(), at = typeof pop === 'object' && pop ? pop : null
  return <div data-testid="cx-page"><PageHeader title="Commission Processing" subtitle={<span className="muted">{run ? tf('Last worked out {date} {time}.', { date: fmtDate(run.at.slice(0, 10)), time: new Date(run.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) }) : t('Every sale that earns commission, and how far each has come.')}</span>} actions={<>
    {r?.process && ready.length > 0 && <Btn variant="primary" icon={<FileCheck2 size={15} />} onClick={() => setPop('sheets')} data-testid="cx-sheets">Prepare for approval</Btn>}{r?.process && <Btn icon={<Calculator size={15} />} onClick={() => setPop('calc')} data-testid="cx-calc">Work it out</Btn>}{r?.adjust && <Btn icon={<SlidersHorizontal size={15} />} onClick={() => setPop('adjust')} data-testid="cx-adjust">Adjust by hand</Btn>}{exportBtn}</>} />
    <div className="toolbar slim cm-bar"><PeriodPick span={span} onChange={setSpan} testid="cx-period" />{(got?.salesmen.length ?? 0) > 1 && <select value={who} onChange={e => setWho(e.target.value)} aria-label={tAttr('Salesman')} data-testid="cx-who"><option value="">{t('All salesmen')}</option>{got!.salesmen.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}
      <select value={state} onChange={e => setState(e.target.value)} aria-label={tAttr('Status')} data-testid="cx-state"><option value="">{t('Every status')}</option>{(state && !states.includes(state) ? [state, ...states] : states).map(s => <option key={s} value={s}>{t(s)}</option>)}</select></div>
    <div className="kpis kpis-4"><Kpi icon={<BadgePercent size={18} />} label="Commission" value={sum(e => n(e.calculated))} sub="worked out in this period" testid="cx-total" /><Kpi icon={<Hourglass size={18} />} label="Waiting to be released" value={sum(e => n(e.calculated) - n(e.released))} sub="for a payment or a target" tone="amber" /><Kpi icon={<FileCheck2 size={18} />} label="Ready for approval" value={aed(ready.reduce((s, e) => s + n(e.released) - n(e.approved), 0))} sub="released, not approved yet" testid="cx-ready" /><Kpi icon={<BadgeCheck size={18} />} label="Approved" value={sum(e => n(e.approved))} sub="to be paid, or paid" tone="green" /></div>
    <Section title="Commission by sale"><EarningsTable testid="cx-table" rows={rows} cols={['no', 'date', 'salesman', 'customer', 'policy', 'sales', 'calculated', 'released', 'calculation', 'eligibility', 'approval', 'settlement']} onOpen={e => setPop({ e, k: 'view' })} empty={t(waitText(got, r?.process ? 'No commission in this period. Activate a policy, then press Work it out.' : 'No commission in this period.'))} /></Section>
    {pop === 'calc' && <CalcPop first={span} onClose={() => setPop(null)} onDone={done} />}{pop === 'adjust' && <Adjust people={got?.salesmen ?? []} branches={got?.branches ?? []} onClose={() => setPop(null)} onSaved={done} />}
    {pop === 'sheets' && <SheetPop rows={ready} span={span} onClose={() => setPop(null)} onDone={() => { done(); navigate({ module: 'sales', page: 'commission-approvals' }) }} />}
    {at?.k === 'view' && <EarningPop e={at.e} onClose={() => setPop(null)} actions={<>{r?.process && at.e.kind === 'invoice' && <Btn onClick={() => setPop({ e: at.e, k: 'share' })} data-testid="cx-share">Share the sale</Btn>}{r?.process && at.e.refused && <Btn variant="primary" onClick={() => setPop({ e: at.e, k: 'again' })} data-testid="cx-again">Send again</Btn>}</>}
      remove={r?.adjust && at.e.kind === 'adjustment' && at.e.approval !== 'Approved' && !at.e.sheet && n(at.e.approved) === 0 && <Btn variant="danger" onClick={() => setPop({ e: at.e, k: 'remove' })} data-testid="cx-remove">Delete</Btn>} />}
    {at?.k === 'share' && <SharePop e={at.e} people={got?.salesmen ?? []} onClose={() => setPop(null)} onSaved={done} />}
    {at?.k === 'again' && <ReasonPop title={tf('Send {no} again?', { no: at.e.docNo })} text={t('It was rejected. It goes on the next commission sheet.')} button="Send again" busy={busy} onClose={() => setPop(null)} onOk={why => void serverAct(() => com.sendAgain([at.e.id], why), 'Ready for approval again.').then(x => { if (x) done() })} />}
    {at?.k === 'remove' && <Modal ask title="Delete this adjustment?" onClose={() => setPop(null)} actions={<><Btn onClick={() => setPop(null)}>Cancel</Btn><Btn variant="danger" disabled={busy} onClick={() => void serverAct(() => com.removeAdjustment(at.e.id), 'Adjustment deleted.').then(x => { if (x !== undefined) done() })} data-testid="cx-remove-ok">Delete</Btn></>}><p>{at.e.salesman}: {aed(at.e.calculated)}. {at.e.reason}</p></Modal>}
  </div>
}
