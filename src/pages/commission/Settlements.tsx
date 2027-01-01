/* Sales Commission Management › Commission Settlements: pay what was approved, through payroll or by a payment voucher. */
import { useReading } from '../../lib/useReading'
import { useState } from 'react'
import { Pencil, Plus } from 'lucide-react'
import { useApp } from '../../lib/store'
import { com, type Named, type Owed, type Settlement, type Setting } from '../../lib/commission'
import { fmtDate, today } from '../../lib/util'
import { t, tCount, tf } from '../../lib/i18n'
import { useOnReportBar, usePageExport } from '../../lib/exportActions'
import { DataTable } from '../../components/DataTable'
import { DocNotes, useNotesWaiting } from '../../components/DocNotes'
import { MasterSelect } from '../../components/MasterSelect'
import { Btn, Field, KV, Modal, PageHeader, Section } from '../../components/ui'
import { aed, EarningsTable, n, ReasonPop, Status, useRead, waitText } from './parts'

const METHOD = { payroll: 'Payroll', payment: 'Payment voucher' } as const
function SettleForm({ owed, banks, setting, cur, onClose, onSaved }: { owed: Owed[]; banks: Named[]; setting: Setting | null; cur?: Settlement; onClose: () => void; onSaved: (id?: string) => void }) {
  const { serverAct, busy, idx } = useApp(), [off, setOff] = useState<string[]>([]), [picked, setPicked] = useState(false), [f, setF] = useState({ method: cur?.method ?? setting?.settleBy ?? 'payroll', date: cur?.date ?? today(), bankAccount: cur?.bankAccount ?? '', reference: cur?.reference ?? '', note: cur?.note ?? '' })
  const fits = (o: Owed) => n(o.amount) > 0 && (f.method === 'payment' || o.employee), chosen = owed.filter(o => fits(o) && !off.includes(o.userId))
  const payDays = chosen.map(o => o.payOn ?? '').filter(d => d > today()).sort(), due = payDays.at(-1), date = cur || picked || !due ? f.date : due
  const list = [...banks, ...(idx.data.bankAccounts ?? []).filter(b => !banks.some(x => x.id === b.account)).map(b => ({ id: b.account, name: b.bankName }))], ok = (cur || chosen.length) && date && (f.method === 'payroll' || f.bankAccount), body = { ...f, date, bankAccount: f.method === 'payment' ? f.bankAccount : null }
  const save = () => void (cur ? serverAct(() => com.editSettlement(cur.id, body), tf('{no} saved.', { no: cur.docNo })).then(r => { if (r) onSaved(cur.id) })
    : serverAct(() => com.settle({ ...body, userIds: chosen.map(o => o.userId) }), r => tf('Saved as draft: {n}. Submit each to pay it.', { n: tCount(r.settlements.length, 'settlement', 'settlements') })).then(r => { if (r) onSaved(r.settlements.length === 1 ? r.settlements[0]!.id : undefined) }))
  return <Modal help="sales:commission-settlements#Pay approved commission" title={cur ? tf('Edit {name}', { name: cur.docNo }) : 'New commission settlement'} onClose={onClose} testid="cl-form" actions={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" disabled={busy || !ok} onClick={save} data-testid="cl-save">Save</Btn></>}>
    <div className="form-grid">
      <Field label="Pay through" helpId="commission-pay-through"><select value={f.method} onChange={e => setF({ ...f, method: e.target.value as Settlement['method'] })} data-testid="cl-method"><option value="payroll">{t('Payroll')}</option><option value="payment">{t('Payment voucher')}</option></select></Field>
      <Field label="Date" required hint={date > today() ? tf('The payment day is {date}. It can be submitted then.', { date: fmtDate(date) }) : undefined}><input type="date" value={date} onChange={e => { setPicked(true); setF({ ...f, date: e.target.value }) }} data-testid="cl-date" /></Field>
      {f.method === 'payment' && <><Field label="Paid from" required><MasterSelect kind="bank" newOnServer noOpen value={f.bankAccount} onChange={bankAccount => setF({ ...f, bankAccount })} testid="cl-bank"><option value="">{t('Choose…')}</option>{list.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</MasterSelect></Field>
        <Field label="Bank reference"><input value={f.reference} maxLength={120} onChange={e => setF({ ...f, reference: e.target.value })} data-testid="cl-ref" /></Field></>}
      <Field label="Note" wide><input value={f.note} maxLength={500} onChange={e => setF({ ...f, note: e.target.value })} data-testid="cl-note" /></Field></div>
    {cur ? <KV items={[[cur.salesman, aed(cur.total)]]} /> : <>{owed.map(o => <label key={o.userId} className="check cm-person"><input type="checkbox" disabled={!fits(o)} checked={fits(o) && !off.includes(o.userId)} onChange={e => setOff(e.target.checked ? off.filter(x => x !== o.userId) : [...off, o.userId])} data-testid={`cl-${o.userId}`} /> <span>{o.salesman}</span> <b>{aed(o.amount)}</b> {o.payOn && <span className="small muted">{tf('Pay on {date}', { date: fmtDate(o.payOn) })}</span>} {!fits(o) && <span className="small muted">{t(n(o.amount) <= 0 ? 'Owes the company: it comes off the next commission' : 'Not linked to an employee, so payroll cannot pay this person')}</span>}</label>)}
      <p className="small muted">{t(f.method === 'payroll' ? 'Once submitted, it is added to the next payroll run and paid with the salary.' : 'Once submitted, the payment is booked: commission payable goes down and the bank goes down.')}</p></>}
  </Modal>
}
function SettlementPop({ id, onClose, onEdit, onChanged }: { id: string; onClose: () => void; onEdit: (s: Settlement) => void; onChanged: () => void }) {
  const { serverAct, busy } = useApp(), [s, again] = useRead(() => com.settlement(id), [id]), [ask, setAsk] = useState<'cancel' | 'discard' | null>(null)
  if (!s) return <Modal ask title="Commission settlement" onClose={onClose} actions={<Btn onClick={onClose}>Close</Btn>}><p>{t(waitText(s, ''))}</p></Modal>
  const step = (what: string, reason = '') => void serverAct(() => com.settlementStep(id, what, reason), r => what === 'submit' ? tf(r.settlement?.status === 'Paid' ? '{no} paid.' : '{no} goes with the next payroll.', { no: s.docNo }) : tf(what === 'cancel' ? '{no} cancelled.' : '{no} deleted.', { no: s.docNo })).then(r => { if (r) { setAsk(null); onChanged(); if (r.settlement) void again(); else onClose() } }), can = (a: string) => s.actions.includes(a)
  return <Modal entry title={`${s.docNo} · ${s.salesman}`} onClose={onClose} testid="cl-pop" edit={can('edit') && <Btn icon={<Pencil size={15} />} onClick={() => onEdit(s)} data-testid="cl-edit">Edit</Btn>} remove={can('discard') && <Btn variant="danger" disabled={busy} onClick={() => setAsk('discard')} data-testid="cl-discard">Delete</Btn>}
    actions={<>{can('submit') && <Btn variant="primary" disabled={busy || s.changed} onClick={() => step('submit')} data-testid="cl-submit">Submit</Btn>}{can('cancel') && <Btn variant="danger" disabled={busy} onClick={() => setAsk('cancel')} data-testid="cl-cancel">Cancel the settlement</Btn>}<Btn onClick={onClose}>Close</Btn></>}>
    <KV items={[['Status', <Status is={s.status} />], ['Salesman', s.salesman], ['Commission', <b data-testid="cl-total">{aed(s.total)}</b>], ['Paid through', t(METHOD[s.method])], ['Date', fmtDate(s.date)], ...(s.bankName ? [['Paid from', s.bankName] as [string, string]] : []), ...(s.reference ? [['Bank reference', s.reference] as [string, string]] : []), ...(s.payrollNo ? [['Payroll', s.payrollNo] as [string, string]] : []), ['Prepared by', s.createdByName ?? '—'], ...(s.note ? [['Note', s.note] as [string, string]] : []), ...(s.reason ? [['Reason', s.reason] as [string, string]] : []), ...(s.journals.length ? [['Journal', s.journals.join(', ')] as [string, string]] : [])]} />
    {s.changed && <p className="cm-wrong">{t('What is owed changed since this was prepared. Delete it and make a new one.')}</p>}
    {s.status === 'Draft' && s.date > today() && can('edit') && <p className="small muted" data-testid="cl-later">{tf('It can be submitted on {date}, its payment day. To pay it sooner, edit it and choose today.', { date: fmtDate(s.date) })}</p>}
    <EarningsTable testid="cl-lines" rows={s.lines} cols={['no', 'date', 'customer', 'policy', 'period', 'sales', 'approved', 'amount']} empty={t('Nothing is on this settlement.')} />
    <DocNotes kind="commission_settlement" id={id} />
    {ask === 'cancel' && <ReasonPop title={tf('Cancel {no}?', { no: s.docNo })} text={t(s.method === 'payment' ? 'The payment is reversed in the books and the commission is owed again.' : 'It is taken out of the next payroll and the commission is owed again.')} button="Cancel the settlement" danger busy={busy} onClose={() => setAsk(null)} onOk={r => step('cancel', r)} />}
    {ask === 'discard' && <Modal ask title={tf('Delete {no}?', { no: s.docNo })} onClose={() => setAsk(null)} actions={<><Btn onClick={() => setAsk(null)}>Cancel</Btn><Btn variant="danger" disabled={busy} onClick={() => step('discard')} data-testid="cl-discard-ok">Delete</Btn></>}><p>{t('The commission on it can be paid with another settlement.')}</p></Modal>}
  </Modal>
}
export function CommissionSettlements() {
  const onBar = useOnReportBar(), { idx } = useApp(), [got, reload] = useRead(com.settlements, [idx.data]), [open, setOpen] = useState<string | null>(null), [form, setForm] = useState<Settlement | 'new' | null>(null)
  useReading(got === undefined)
  const r = got?.rights, owed = got?.owed ?? [], rows = got?.rows ?? [], mayPay = owed.filter(o => got?.admin || o.userId !== got?.me), exportBtn = usePageExport({ allow: !!r?.export, onBar, testid: 'cl-export' })
  useNotesWaiting('commission_settlement', setOpen)
  return <div data-testid="cl-page"><PageHeader title="Commission Settlements" subtitle={<span className="muted">{t('Pay approved commission once, with payroll or from the bank.')}</span>} actions={<>{r?.settle && mayPay.some(o => n(o.amount) > 0) && <Btn variant="primary" icon={<Plus size={15} />} onClick={() => setForm('new')} data-testid="cl-new">Pay commission</Btn>}{exportBtn}</>} />
    <Section title="Owed now"><div data-testid="cl-owed"><DataTable phoneStack cols={[{ key: 'who', label: 'Salesman', card: 'title' }, { key: 'sales', label: 'Sales', type: 'num' }, { key: 'amount', label: 'Approved, not paid', type: 'aed', total: true, card: 'amount' }, ...(owed.some(o => o.payOn) ? [{ key: 'on', label: 'Pay on', type: 'date' as const }] : []), { key: 'how', label: 'Payroll' }]} rows={owed.map(o => ({ on: o.payOn ?? '', _id: o.userId, who: o.salesman, sales: o.sales, amount: n(o.amount), how: t(o.employee ? 'Yes' : 'Not an employee') }))} empty={t(waitText(got, 'Nothing is owed. Approved commission appears here.'))} /></div></Section>
    <Section title="Settlements"><div data-testid="cl-table"><DataTable tools cols={[{ key: 'no', label: 'Settlement no.', card: 'title' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'who', label: 'Salesman', card: 'party' }, { key: 'how', label: 'Paid through' }, { key: 'ref', label: 'Reference', wrap: true }, { key: 'total', label: 'Commission', type: 'aed', total: true, card: 'amount' }, { key: 'status', label: 'Status', render: x => <Status is={String(x.status)} />, card: 'status' }]}
      rows={rows.map(s => ({ _id: s.id, no: s.docNo, date: s.date, who: s.salesman, how: t(METHOD[s.method]), ref: s.payrollNo ?? s.reference, total: n(s.total), status: s.status }))} onRowClick={x => setOpen(String(x._id))} rowName={x => String(x.no)} empty={t(waitText(got, 'Nothing was paid yet.'))} /></div></Section>
    {open && !form && <SettlementPop id={open} onClose={() => setOpen(null)} onEdit={setForm} onChanged={() => void reload()} />}
    {form && <SettleForm owed={mayPay} banks={got?.banks ?? []} setting={got?.setting ?? null} cur={form === 'new' ? undefined : form} onClose={() => setForm(null)} onSaved={id => { setForm(null); void reload(); if (id) setOpen(id) }} />}
  </div>
}
