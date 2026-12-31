/* Sales Commission Management › Commission Approvals: one sheet for each salesman, saved as a draft, submitted, then approved or rejected. */
import { inBrackets, useReading } from '../../lib/useReading'
import { useState } from 'react'
import { useApp } from '../../lib/store'
import { com, type Sheet } from '../../lib/commission'
import { fmtDate } from '../../lib/util'
import { t, tAttr, tCount, tf } from '../../lib/i18n'
import { useOnReportBar, usePageExport } from '../../lib/exportActions'
import { useSelection } from '../../components/Selection'
import { DataTable } from '../../components/DataTable'
import { DocNotes, useNotesWaiting } from '../../components/DocNotes'
import { Btn, KV, Modal, PageHeader, Section } from '../../components/ui'
import { aed, EarningsTable, n, ReasonPop, Status, useRead, waitText } from './parts'

const LABEL: Record<string, string> = { submit: 'Submit', approve: 'Approve', reject: 'Reject', refresh: 'Bring up to date', recall: 'Take back', discard: 'Delete' }
const SAID: Record<string, string> = { submit: '{no} submitted.', approve: '{no} approved.', reject: '{no} rejected.', refresh: '{no} is up to date.', recall: '{no} is a draft again.', discard: '{no} deleted.' }
const ORDER = ['approve', 'submit', 'refresh', 'reject', 'recall']
/** One sheet: what is on it, and the next step. Also opened from My Tasks and from the bell. */
export function SheetPop({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged?: () => void }) {
  const { serverAct, busy } = useApp(), [s, again] = useRead(() => com.sheet(id), [id]), [ask, setAsk] = useState<'reject' | 'discard' | null>(null)
  if (!s) return <Modal ask title="Commission sheet" onClose={onClose} actions={<Btn onClick={onClose}>Close</Btn>}><p>{t(waitText(s, ''))}</p></Modal>
  const step = (what: string, reason = '') => void serverAct(() => com.sheetStep(id, what, reason), r => what === 'submit' && r.sheet?.approval?.status === 'pending' ? tf('{no} submitted. It waits for an approval first.', { no: s.docNo }) : tf(SAID[what]!, { no: s.docNo })).then(r => { if (r) { setAsk(null); onChanged?.(); if (r.sheet) void again(); else onClose() } })
  return <Modal entry title={`${s.docNo} · ${s.salesman}`} onClose={onClose} testid="cv-pop" remove={s.actions.includes('discard') && <Btn variant="danger" disabled={busy} onClick={() => setAsk('discard')} data-testid="cv-discard">{LABEL.discard}</Btn>}
    actions={<>{ORDER.filter(a => s.actions.includes(a)).map(a => <Btn key={a} variant={a === 'approve' || a === 'submit' ? 'primary' : a === 'reject' ? 'danger' : 'default'} disabled={busy || (a === 'submit' && s.changed)} title={a === 'submit' && s.changed ? t('Bring it up to date first.') : undefined} onClick={() => a === 'reject' ? setAsk(a) : step(a)} data-testid={`cv-${a}`}>{LABEL[a]}</Btn>)}<Btn onClick={onClose}>Close</Btn></>}>
    <KV items={[['Status', <Status is={s.status} />], ['Salesman', s.salesman], ['Date', fmtDate(s.date)], ['Commission', <b data-testid="cv-total">{aed(s.total)}</b>], ['Prepared by', s.createdByName ?? '—'], ...(s.submittedByName ? [['Submitted by', s.submittedByName] as [string, string]] : []), ...(s.decidedByName ? [[s.status === 'Rejected' ? 'Rejected by' : 'Approved by', `${s.decidedByName}, ${fmtDate((s.decidedAt ?? '').slice(0, 10))}`] as [string, string]] : []), ...(s.note ? [['Note', s.note] as [string, string]] : []), ...(s.reason ? [['Reason', s.reason] as [string, string]] : []), ...(s.journals.length ? [['Journal', s.journals.join(', ')] as [string, string]] : [])]} />
    {s.approval?.message && <p className="small" data-testid="cv-waits">{s.approval.message}</p>}{s.changed && <p className="cm-wrong" data-testid="cv-changed">{t('The figures changed since this sheet was prepared. Bring it up to date, then submit it.')}</p>}
    <EarningsTable testid="cv-lines" rows={s.lines} cols={['no', 'date', 'customer', 'policy', 'period', 'sales', 'calculated', 'released', 'amount', 'eligibility']} empty={t('Nothing is on this sheet.')} />
    <DocNotes kind="commission_sheet" id={id} />
    {ask === 'reject' && <ReasonPop title={tf('Reject {no}?', { no: s.docNo })} button="Reject" danger busy={busy} onClose={() => setAsk(null)} onOk={r => step('reject', r)} />}
    {ask === 'discard' && <Modal ask title={tf('Delete {no}?', { no: s.docNo })} onClose={() => setAsk(null)} actions={<><Btn onClick={() => setAsk(null)}>Cancel</Btn><Btn variant="danger" disabled={busy} onClick={() => step('discard')} data-testid="cv-discard-ok">Delete</Btn></>}><p>{t('The commission on it is ready for approval again.')}</p></Modal>}
  </Modal>
}
const TABS = ['To do', 'Approved', 'Rejected', 'All'] as const
export function CommissionApprovals() {
  const onBar = useOnReportBar(), { idx, serverAct, busy } = useApp(), [got, reload] = useRead(com.sheets, [idx.data]), [tab, setTab] = useState<typeof TABS[number]>('To do'), [open, setOpen] = useState<string | null>(null), sel = useSelection(), [ask, setAsk] = useState<'approve' | 'reject' | null>(null)
  useReading(got === undefined)
  const all = got?.rows ?? [], inTab = (s: Sheet, x: typeof TABS[number]) => x === 'All' || (x === 'To do' ? s.status === 'Draft' || s.status === 'Submitted' : s.status === x), rows = all.filter(s => inTab(s, tab)), chosen = rows.filter(s => sel.has(s.id))
  const exportBtn = usePageExport({ allow: !!got?.rights.export, onBar, testid: 'cv-export' }), able = (step: string) => chosen.filter(s => s.actions.includes(step) && !(step === 'submit' && s.changed))
  const many = (step: 'submit' | 'approve' | 'reject', reason = '') => { const go = able(step); void serverAct(() => com.sheetsStep(go.map(s => s.id), step, reason), r => { const bad = r.results.filter(x => !x.ok); return `${tf('{done} of {n} done.', { done: r.done, n: go.length })}${bad.length ? ` ${bad.map(x => `${x.docNo}: ${x.problem}`).join(' ')}` : ''}` }).then(r => { if (r) { setAsk(null); sel.clear(); void reload() } }) }
  const can = rows.some(s => s.actions.some(a => ['submit', 'approve'].includes(a)))
  useNotesWaiting('commission_sheet', setOpen)
  return <div data-testid="cv-page"><PageHeader title="Commission Approvals" subtitle={<span className="muted">{t('Approved commission is owed to the salesman and can be paid.')}</span>} actions={exportBtn} />
    <div className="toolbar slim cm-bar"><div className="seg" role="tablist" aria-label={tAttr('Commission sheets')}>{TABS.map(x => <button key={x} role="tab" type="button" aria-selected={tab === x} className={tab === x ? 'on' : ''} onClick={() => { setTab(x); sel.clear() }} data-testid={`cv-tab-${x.toLowerCase().replace(' ', '-')}`}>{t(x)}{inBrackets(all.filter(s => inTab(s, x)).length, got !== undefined)}</button>)}</div>
      {chosen.length > 0 && <>{able('submit').length > 0 && <Btn size="sm" variant="primary" disabled={busy} onClick={() => many('submit')} data-testid="cv-many-submit">{tf('Submit {n}', { n: able('submit').length })}</Btn>}{able('approve').length > 0 && <><Btn size="sm" variant="primary" disabled={busy} onClick={() => setAsk('approve')} data-testid="cv-many-approve">{tf('Approve {n}', { n: able('approve').length })}</Btn><Btn size="sm" variant="danger" disabled={busy} onClick={() => setAsk('reject')} data-testid="cv-many-reject">{tf('Reject {n}', { n: able('reject').length })}</Btn></>}</>}</div>
    <Section><div data-testid="cv-table"><DataTable tools {...(can ? { select: sel } : {})} selectable={r => (r._s as Sheet).actions.some(a => ['submit', 'approve'].includes(a))} cols={[{ key: 'no', label: 'Sheet no.', card: 'title' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'who', label: 'Salesman', card: 'party' }, { key: 'sales', label: 'Sales', type: 'num' }, { key: 'total', label: 'Commission', type: 'aed', total: true, card: 'amount' }, { key: 'by', label: 'Prepared by' }, { key: 'decided', label: 'Decided by' }, { key: 'waits', label: 'Waiting for', wrap: true }, { key: 'status', label: 'Status', render: r => <Status is={String(r.status)} />, card: 'status' }]}
      rows={rows.map(s => ({ _id: s.id, _s: s, no: s.docNo, date: s.date, who: s.salesman, sales: s.sales, total: n(s.total), by: s.createdByName, decided: s.decidedByName, waits: s.changed ? t('To be brought up to date') : s.approval?.status === 'pending' ? s.approval.message : s.status === 'Submitted' ? t('Commission approval') : '', status: s.status }))} onRowClick={r => setOpen(String(r._id))} rowName={r => String(r.no)}
      empty={t(waitText(got, tab === 'To do' ? 'Nothing waits here. Sheets are prepared in Commission Processing.' : 'No commission sheets here.'))} /></div></Section>
    {open && <SheetPop id={open} onClose={() => setOpen(null)} onChanged={() => void reload()} />}
    {ask === 'approve' && <Modal ask title={tf('Approve {n}?', { n: tCount(able('approve').length, 'commission sheet', 'commission sheets') })} onClose={() => setAsk(null)} testid="cv-many-pop" actions={<><Btn onClick={() => setAsk(null)}>Cancel</Btn><Btn variant="primary" disabled={busy} onClick={() => many('approve')} data-testid="cv-many-ok">Approve</Btn></>}><KV items={able('approve').map(s => [s.salesman, aed(s.total)])} /></Modal>}
    {ask === 'reject' && <ReasonPop title={tf('Reject {n}?', { n: tCount(able('reject').length, 'commission sheet', 'commission sheets') })} button="Reject" danger busy={busy} onClose={() => setAsk(null)} onOk={r => many('reject', r)} />}
  </div>
}
