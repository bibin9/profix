import { t as tx } from '../lib/i18n'
import { useState } from 'react'
import { MasterSelect } from '../components/MasterSelect'
import { Plus, Landmark, FileCheck2, Wallet, AlarmClock, Ship } from 'lucide-react'
import { useApp } from '../lib/store'
import { ServerLcPage } from './ServerProcurement'
import { lcs, trs, openLc, docsReceived, settleLc, repayTr, cancelLc, lcSummary, trInterest, type LetterOfCredit } from '../lib/lc'
import { billBalance } from '../lib/accounting'
import { CURRENCIES, rateOn, fmtFx } from '../lib/currency'
import { DataTable } from '../components/DataTable'
import { Kpi } from '../components/Kpi'
import { Btn, PageHeader, Section, Field, Badge, FormCtl } from '../components/ui'
import { addDays, daysBetween, fmtAED, fmtAEDShort, fmtDate, today, currencyCode } from '../lib/util'
import { PartyRating } from '../drawers/PartyRating'

type Form = { supplierId: string; poId: string; bankAccount: string; bankRef: string; currency: string; amountFx: string; rate: string; marginPct: string; charges: string; terms: 'sight' | 'usance'; usanceDays: string; lastShipment: string; expiry: string; incoterm: string; port: string }
const tone = (s: LetterOfCredit['status']) => (s === 'Open' ? 'blue' : s === 'Documents received' ? 'amber' : s === 'Settled' ? 'green' : 'neutral') as 'blue' | 'amber' | 'green' | 'neutral'

/** Letters of credit for imports, and the trust receipt loans that pay for them. */
export function LcPage() { const { server } = useApp(); return server ? <ServerLcPage /> : <DemoLcPage /> }
function DemoLcPage() {
  const { idx, act, user, busy, can, openDrawer } = useApp()
  const d = idx.data
  const t = today()
  const sum = lcSummary(d, t)
  const canPost = can('finance', 'post')
  const banks = d.accounts.filter(a => a.bank && a.code !== '1120' && a.code !== '1130')
  const blank = (): Form => ({ supplierId: d.suppliers.find(s => s.vatTreatment === 'overseas')?.id ?? '', poId: '', bankAccount: banks[0]?.code ?? '', bankRef: '', currency: 'USD', amountFx: '', rate: String(rateOn(d, 'USD', t) || ''), marginPct: '15', charges: '', terms: 'sight', usanceDays: '90', lastShipment: addDays(t, 30), expiry: addDays(t, 45), incoterm: 'CFR', port: 'Jebel Ali' })
  const [f, setF] = useState<Form | null>(null)
  const [settle, setSettle] = useState<{ id: string; billId: string; mode: 'cash' | 'tr'; days: string; rate: string } | null>(null)
  const sup = (id: string) => idx.suppliers.get(id)?.name ?? id
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF(x => x && ({ ...x, [k]: e.target.value, ...(k === 'currency' ? { rate: String(rateOn(d, e.target.value, t) || (e.target.value === currencyCode() ? 1 : '')) } : {}) }))
  const save = () => f && act(dd => openLc(dd, { supplierId: f.supplierId, poId: f.poId || undefined, bankAccount: f.bankAccount, bankRef: f.bankRef, currency: f.currency, amountFx: Number(f.amountFx), rate: Number(f.rate), marginPct: Number(f.marginPct), charges: Number(f.charges || 0),
    terms: f.terms, usanceDays: Number(f.usanceDays), lastShipment: f.lastShipment, expiry: f.expiry, incoterm: f.incoterm, port: f.port }, user.id), 'Letter of credit opened: margin and charges booked from the bank.') && setF(null)
  const lcFor = (id: string) => lcs(d).find(l => l.id === id)!
  const billsFor = (lc: LetterOfCredit) => d.bills.filter(b => b.supplierId === lc.supplierId && billBalance(b) > 0 && !b.hold && (!lc.poId || !b.poId || b.poId === lc.poId))
  const doSettle = () => settle && act(dd => settleLc(dd, settle.id, { billId: settle.billId, mode: settle.mode, trDays: Number(settle.days), trRatePct: Number(settle.rate) }, user.id),
    settle.mode === 'tr' ? 'Bill paid by the bank; trust receipt loan opened.' : 'Bill paid under the LC.') && setSettle(null)
  const amt = Number(f?.amountFx) * (f?.currency === currencyCode() ? 1 : Number(f?.rate))

  return (
    <div>
      <PageHeader title="Letters of Credit (LC) & Trust Receipts" subtitle={<span className="muted">Imports paid through the bank. Open a letter of credit for the mill: the bank holds a cash margin. When the shipping documents arrive the bank pays the supplier, from your account or as a trust receipt loan you repay with interest later.</span>}
        actions={canPost && !f && <Btn variant="primary" icon={<Plus size={16} />} onClick={() => setF(blank())} data-testid="lc-new">Open an LC</Btn>} />
      <div className="kpis kpis-4">
        <Kpi icon={<Landmark size={18} />} label="Open LCs" value={fmtAEDShort(sum.openValue)} sub={`${sum.openCount} letter${sum.openCount === 1 ? '' : 's'} of credit`} testid="lc-open" />
        <Kpi icon={<Wallet size={18} />} label="Margin held by banks" value={fmtAEDShort(sum.marginHeld)} sub="cash blocked on open LCs" tone="navy" />
        <Kpi icon={<FileCheck2 size={18} />} label="Trust receipts owed" value={fmtAEDShort(sum.trOutstanding)} sub={`${sum.trCount} loan${sum.trCount === 1 ? '' : 's'} · interest so far ${fmtAED(sum.interestAccrued)}`} tone="amber" testid="tr-owed" />
        <Kpi icon={<AlarmClock size={18} />} label="Due in 14 days" value={String(sum.trDueSoon.length + sum.expiringSoon.length)} sub={`${sum.trDueSoon.length} TR repayments · ${sum.expiringSoon.length} LC expiries`} tone={sum.trDueSoon.length + sum.expiringSoon.length ? 'red' : 'teal'} />
      </div>

      {f && <Section title="Open a letter of credit">
        <div className="form-grid" data-testid="lc-form">
          <Field label="Supplier (beneficiary)"><MasterSelect kind="supplier" newOnServer value={f.supplierId} onChange={v => setF(x => x && ({ ...x, supplierId: v }))} testid="lcf-supplier"><option value="">{tx('Choose…')}</option>{d.suppliers.filter(s => !s.internal).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</MasterSelect>{f.supplierId && <PartyRating type="suppliers" id={f.supplierId} />}</Field>
          <Field label="Purchase order" hint="Optional"><select value={f.poId} onChange={set('poId')}><option value="">{tx('None')}</option>{d.pos.filter(p => p.supplierId === f.supplierId).map(p => <option key={p.id} value={p.id}>{p.no} · {fmtDate(p.date)}</option>)}</select></Field>
          <Field label="Issuing bank account"><select value={f.bankAccount} onChange={set('bankAccount')} data-testid="lcf-bank">{banks.map(a => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</select></Field>
          <Field label="Bank's LC number"><input value={f.bankRef} onChange={set('bankRef')} placeholder="e.g. ENBD/ILC/26/05120" data-testid="lcf-ref" /></Field>
          <Field label="Currency"><select value={f.currency} onChange={set('currency')} data-testid="lcf-cur"><option>AED</option>{CURRENCIES.map(c => <option key={c.code}>{c.code}</option>)}</select></Field>
          <Field label={`Amount (${f.currency})`}><input type="number" min={0} step={0.01} value={f.amountFx} onChange={set('amountFx')} data-testid="lcf-amount" /></Field>
          {f.currency !== currencyCode() && <Field label={`Rate (${currencyCode()} for 1)`}><input type="number" min={0} step={0.0001} value={f.rate} onChange={set('rate')} data-testid="lcf-rate" /></Field>}
          <Field label="Cash margin %" hint={amt > 0 ? `${fmtAED(amt * Number(f.marginPct) / 100)} held from the account` : 'Share of the LC the bank blocks'}><input type="number" min={0} max={100} value={f.marginPct} onChange={set('marginPct')} data-testid="lcf-margin" /></Field>
          <Field label="Bank charges (AED)" hint="Opening commission, SWIFT"><input type="number" min={0} step={0.01} value={f.charges} onChange={set('charges')} data-testid="lcf-charges" /></Field>
          <Field label="Payment"><select value={f.terms} onChange={set('terms')} data-testid="lcf-terms"><option value="sight">At sight</option><option value="usance">Usance (deferred)</option></select></Field>
          {f.terms === 'usance' && <Field label="Usance days"><input type="number" min={1} value={f.usanceDays} onChange={set('usanceDays')} /></Field>}
          <Field label="Latest shipment"><input type="date" value={f.lastShipment} onChange={set('lastShipment')} data-testid="lcf-ship" /></Field>
          <Field label="Expiry"><input type="date" value={f.expiry} onChange={set('expiry')} data-testid="lcf-expiry" /></Field>
          <Field label="Incoterm"><select value={f.incoterm} onChange={set('incoterm')}>{['FOB', 'CFR', 'CIF', 'EXW', 'FCA'].map(x => <option key={x}>{x}</option>)}</select></Field>
          <Field label="Port of discharge"><input value={f.port} onChange={set('port')} /></Field>
        </div>
        <div className="inline-form"><Btn variant="primary" disabled={busy} onClick={save} data-testid="lcf-save">Open LC</Btn><FormCtl dirty={JSON.stringify(f) !== JSON.stringify(blank())} onReset={() => setF(blank())} /><Btn onClick={() => setF(null)}>Cancel</Btn></div>
      </Section>}

      {settle && (() => { const lc = lcFor(settle.id); const bs = billsFor(lc); const b = d.bills.find(x => x.id === settle.billId); const pay = b ? Math.min(billBalance(b), lc.amount) : 0; const rest = Math.max(0, pay - Math.min(lc.margin, pay))
        return <Section title={`Settle ${lc.no}: the bank pays ${sup(lc.supplierId)}`}>
          <div className="form-grid" data-testid="lc-settle">
            <Field label="Supplier bill"><select value={settle.billId} onChange={e => setSettle({ ...settle, billId: e.target.value })} data-testid="lcs-bill"><option value="">{tx('Choose…')}</option>{bs.map(x => <option key={x.id} value={x.id}>{x.no} · {x.supplierRef} · {fmtAED(billBalance(x))} open</option>)}</select></Field>
            <Field label="Balance after the margin"><select value={settle.mode} onChange={e => setSettle({ ...settle, mode: e.target.value as 'cash' | 'tr' })} data-testid="lcs-mode"><option value="tr">Trust receipt loan from the bank</option><option value="cash">Paid from our account now</option></select></Field>
            {settle.mode === 'tr' && <><Field label="Loan term (days)"><input type="number" min={1} max={360} value={settle.days} onChange={e => setSettle({ ...settle, days: e.target.value })} data-testid="lcs-days" /></Field>
              <Field label="Interest % a year"><input type="number" min={0} step={0.01} value={settle.rate} onChange={e => setSettle({ ...settle, rate: e.target.value })} data-testid="lcs-rate" /></Field></>}
          </div>
          {b && <p className="small" data-testid="lcs-split">{fmtAED(pay)} paid to the supplier: {fmtAED(Math.min(lc.margin, pay))} from the margin, {fmtAED(rest)} {settle.mode === 'tr' ? `as a trust receipt due ${fmtDate(addDays(t, Number(settle.days) || 0))}, interest about ${fmtAED(trInterest({ amount: rest, ratePct: Number(settle.rate) || 0 }, Number(settle.days) || 0))}` : 'from the bank account'}.</p>}
          {!bs.length && <p className="small muted">No open bill from this supplier yet. Record the mill's invoice as a bill first (Purchase › Goods Receipts, or a direct bill).</p>}
          <div className="inline-form"><Btn variant="primary" disabled={busy || !settle.billId} onClick={doSettle} data-testid="lcs-save">Settle</Btn><Btn onClick={() => setSettle(null)}>Cancel</Btn></div>
        </Section> })()}

      <Section title={<span><Ship size={16} aria-hidden /> Letters of credit</span>}>
        <DataTable compact cols={[{ key: 'no', label: 'LC' }, { key: 'ref', label: 'Bank ref' }, { key: 'sup', label: 'Supplier' }, { key: 'fx', label: 'Amount' }, { key: 'amount', label: 'AED', type: 'aed', total: true },
          { key: 'margin', label: 'Margin', type: 'aed' }, { key: 'terms', label: 'Terms' }, { key: 'expiry', label: 'Expiry', type: 'date' },
          { key: 'status', label: 'Status', render: r => <Badge tone={tone(r.status as LetterOfCredit['status'])}>{String(r.status)}</Badge> },
          { key: 'act', label: '', noSort: true, render: r => { const lc = lcFor(String(r._id)); if (!canPost) return null
            return <span className="inline-form" onClick={e => e.stopPropagation()}>
              {lc.status === 'Open' && <Btn size="sm" onClick={() => act(dd => docsReceived(dd, lc.id, {}, user.id), 'Shipping documents recorded.')} data-testid={`lc-docs-${lc.no}`}>Docs in</Btn>}
              {lc.status === 'Documents received' && <Btn size="sm" variant="primary" onClick={() => setSettle({ id: lc.id, billId: billsFor(lc)[0]?.id ?? '', mode: 'tr', days: String(lc.usanceDays ?? 90), rate: '6.5' })} data-testid={`lc-settle-${lc.no}`}>Settle</Btn>}
              {(lc.status === 'Open' || lc.status === 'Documents received') && <Btn size="sm" variant="ghost" onClick={() => act(dd => cancelLc(dd, lc.id, lc.expiry < t ? 'Expired unused' : 'Order cancelled', user.id), 'LC cancelled: margin returned to the account.')}>Cancel</Btn>}
            </span> } }]}
          rows={[...lcs(d)].reverse().map(l => ({ _id: l.id, no: l.no, ref: l.bankRef, sup: sup(l.supplierId), fx: fmtFx(l.amountFx, l.currency), amount: l.amount, margin: l.margin, terms: l.terms === 'sight' ? 'Sight' : `Usance ${l.usanceDays}d`, expiry: l.expiry, status: l.status }))}
          onRowClick={r => { const b = lcFor(String(r._id)).billId; if (b) openDrawer({ kind: 'bill', id: b }) }}
          empty="No letters of credit yet." />
      </Section>

      <Section title={<span><FileCheck2 size={16} aria-hidden /> Trust receipts</span>}>
        <DataTable compact cols={[{ key: 'no', label: 'TR' }, { key: 'lc', label: 'Under LC' }, { key: 'date', label: 'From', type: 'date' }, { key: 'sup', label: 'Supplier paid' }, { key: 'amount', label: 'Loan', type: 'aed', total: true },
          { key: 'rate', label: 'Rate' }, { key: 'due', label: 'Due', type: 'date' }, { key: 'interest', label: 'Interest', type: 'aed', total: true }, { key: 'status', label: 'Status' },
          { key: 'act', label: '', noSort: true, render: r => { const tr = trs(d).find(x => x.id === r._id)!; return !tr.repaidOn && canPost ? <span onClick={e => e.stopPropagation()}><Btn size="sm" variant="primary" onClick={() => act(dd => repayTr(dd, tr.id, {}, user.id), 'Trust receipt repaid with interest.')} data-testid={`tr-repay-${tr.no}`}>Repay</Btn></span> : null } }]}
          rows={[...trs(d)].reverse().map(x => { const days = daysBetween(x.date, x.repaidOn ?? t); const left = daysBetween(t, x.dueDate)
            return { _id: x.id, no: x.no, lc: lcs(d).find(l => l.id === x.lcId)?.no ?? '', date: x.date, sup: sup(x.supplierId), amount: x.amount, rate: `${x.ratePct}% · ${x.days} days`, due: x.dueDate,
              interest: x.interest ?? trInterest(x, days), status: x.repaidOn ? `Repaid ${fmtDate(x.repaidOn)}` : left < 0 ? `Overdue ${-left} days` : `${left} days left` } })}
          empty="No trust receipts. Settle an LC with a trust receipt loan to see one here." />
        <p className="small muted">Postings: opening an LC moves the margin to 1285 LC Margin Deposits and the charges to Bank Charges. Settling clears the supplier's bill; a trust receipt is a loan in 2180 Trust Receipt Loans until repaid, with interest to 6620.</p>
      </Section>
    </div>
  )
}
