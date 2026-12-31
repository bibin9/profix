import { t as tx, tf } from '../lib/i18n'
import { tAttr } from '../lib/i18n'
import { DeleteRecord } from '../components/DeleteRecord'
import { useState } from 'react'
import { MasterSelect, WrapSelect } from '../components/MasterSelect'
import { CalendarClock, HandCoins, Receipt, Wallet } from 'lucide-react'
import { useApp } from '../lib/store'
import { advances, advLeft, advRecovered, applyTermsTo, assignTerms, openInstalments, payAdvance, recoverAdvance, recoverableBills, saveTerms, schedule, suggestedRecovery, termsList, type TermLine } from '../lib/terms'
import { DataTable } from '../components/DataTable'
import { Btn, PageHeader, Section, Badge, Field, FormCtl, StatusBadge } from '../components/ui'
import { AdvancePrint, DepositUses } from '../drawers/Deposit'
import { depositStatus } from '../lib/deposits'
import { Kpi } from '../components/Kpi'
import { fmtAED, fmtDate, today } from '../lib/util'
import { docTermsOnServer, partyTermsOnServer, termsOnServer, partyAdvanceOnServer, applyPartyAdvanceOnServer } from '../lib/server'

const sTone = (s: string) => (s === 'Paid' ? 'green' : s === 'Overdue' ? 'red' : s === 'Part paid' ? 'amber' : 'blue') as 'green' | 'red' | 'amber' | 'blue'

/** Procurement › Supplier Advances: money paid before the bill, and what is left to recover from later bills. */
export function SupplierAdvancesPage() {
  const { idx, act, user, busy, can, openDrawer, server, serverAct, prefs, branchesAllowed } = useApp()
  const d = idx.data
  const list = [...advances(d)].sort((a, b) => b.date.localeCompare(a.date))
  const [sel, setSel] = useState<string | null>(list.find(a => advLeft(a) > 0)?.id ?? null)
  const [add, setAdd] = useState(false)
  const sups = d.suppliers.filter(s => !s.internal)
  // on the server an advance without an order needs its branch: the one in view, else the user's first
  const myBranches = d.branches.filter(b => branchesAllowed === 'all' || branchesAllowed.includes(b.id))
  const advBlank = () => ({ supplierId: '', poId: '', amount: '', recoveryPct: '100', bankAccount: '1110', note: '', branchId: prefs.branch !== 'all' ? prefs.branch : myBranches[0]?.id ?? '' })
  const [f, setF] = useState(advBlank)
  const paid = (id: string) => { setAdd(false); setSel(id); setF({ ...f, amount: '', note: '' }) }
  const pay = () => {
    if (server) { void serverAct(() => partyAdvanceOnServer('supplier', { partyId: f.supplierId, orderId: f.poId || undefined, branchId: f.branchId, amount: Number(f.amount), recoveryPct: Number(f.recoveryPct), bankAccount: f.bankAccount, note: f.note }),
      r => `Advance ${r.docNo} paid. It sits in Advances to Suppliers until it is recovered.`).then(r => { if (r) paid(r.id) }); return }
    let id = ''; if (act(dd => { id = payAdvance(dd, { supplierId: f.supplierId, poId: f.poId, amount: Number(f.amount), recoveryPct: Number(f.recoveryPct), bankAccount: f.bankAccount, note: f.note }, user.id).id }, 'Advance paid. It sits in Advances to Suppliers until it is recovered.')) paid(id)
  }
  const recover = (advId: string, billId: string, amount: number) => server
    ? void serverAct(() => applyPartyAdvanceOnServer('supplier', advId, billId, amount), 'Advance recovered. The bill needs that much less cash.')
    : act(dd => { recoverAdvance(dd, advId, billId, amount, user.id) }, 'Advance recovered. The bill needs that much less cash.')
  const [amt, setAmt] = useState<Record<string, string>>({})
  const a = list.find(x => x.id === sel)
  const canPay = can('finance', 'post')
  const sup = (id: string) => d.suppliers.find(s => s.id === id)?.name ?? id
  const pos = d.pos.filter(p => p.supplierId === f.supplierId && p.status !== 'Awaiting approval')
  const out = list.reduce((s, x) => s + advLeft(x), 0)

  return (
    <div>
      <PageHeader title="Supplier Advances" subtitle={<span className="muted">{tx('Money paid to a supplier or subcontractor before their bill: a mobilisation advance on a contract, or a deposit on an import order. It is recovered from their bills, in full or a share of each bill, so you never pay twice.')}</span>}
        actions={canPay ? <Btn variant="primary" onClick={() => setAdd(!add)} data-testid="adv-new">Pay an advance</Btn> : undefined} />
      <div className="kpis kpis-4">
        <Kpi icon={<HandCoins size={18} />} label="Still to recover" value={fmtAED(out)} sub={`${list.filter(x => advLeft(x) > 0).length} open advances`} tone="amber" testid="adv-out" />
        <Kpi icon={<Wallet size={18} />} label="Paid in advance" value={fmtAED(list.reduce((s, x) => s + x.amount, 0))} sub="all advances" />
        <Kpi icon={<Receipt size={18} />} label="Recovered from bills" value={fmtAED(list.reduce((s, x) => s + advRecovered(x), 0))} sub={`${list.reduce((s, x) => s + x.recoveries.length, 0)} recoveries`} tone="green" />
        <Kpi icon={<CalendarClock size={18} />} label="Bills to recover from" value={String(new Set(list.filter(x => advLeft(x) > 0).flatMap(x => recoverableBills(d, x).map(b => b.id))).size)} sub="open bills from these suppliers" />
      </div>

      {add && <Section title="Pay an advance">
        <div className="form-grid" data-testid="adv-form">
          <Field label="Supplier"><MasterSelect kind="supplier" newOnServer noOpen value={f.supplierId} onChange={v => setF(x => ({ ...x, supplierId: v, poId: '' }))} testid="adv-supplier"><option value="">{tx('Choose…')}</option>{sups.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</MasterSelect></Field>
          <Field label="Against order (optional)"><select value={f.poId} onChange={e => setF({ ...f, poId: e.target.value })} data-testid="adv-po"><option value="">{tx('No order: a contract or mobilisation advance')}</option>{pos.map(p => <option key={p.id} value={p.id}>{p.no} · {fmtAED(p.lines.reduce((s, l) => s + l.qty * l.cost, 0))}</option>)}</select></Field>
          <Field label="Amount (AED)"><input value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} inputMode="decimal" data-testid="adv-amount" /></Field>
          <Field label="Recover from each bill" hint="100% recovers it from the next bill; 20% holds back a fifth of each progress bill"><select value={f.recoveryPct} onChange={e => setF({ ...f, recoveryPct: e.target.value })} data-testid="adv-pct">{[100, 50, 25, 20, 10].map(n => <option key={n} value={n}>{n}%</option>)}</select></Field>
          {server && !f.poId && myBranches.length > 1 && <Field label="Branch"><select value={f.branchId} onChange={e => setF({ ...f, branchId: e.target.value })} data-testid="adv-branch">{myBranches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>}
          <Field label="Paid from"><MasterSelect kind="bank" newOnServer value={f.bankAccount} onChange={v => setF({ ...f, bankAccount: v })}>{d.accounts.filter(x => x.bank).map(x => <option key={x.code} value={x.code}>{x.name}</option>)}</MasterSelect></Field>
          <Field label="Note" wide><input value={f.note} onChange={e => setF({ ...f, note: e.target.value })} placeholder={tAttr('e.g. Mobilisation advance, 10% of subcontract')} /></Field>
        </div>
        <div className="inline-form"><Btn variant="primary" disabled={busy || !f.supplierId} onClick={pay} data-testid="adv-save">Pay advance</Btn><FormCtl dirty={JSON.stringify(f) !== JSON.stringify(advBlank())} onReset={() => setF(advBlank())} /><Btn onClick={() => setAdd(false)}>Cancel</Btn></div>
      </Section>}

      {a && <Section title={<>{a.no} · {sup(a.supplierId)} <Badge tone={advLeft(a) > 0 ? 'amber' : 'green'}>{advLeft(a) > 0 ? `${fmtAED(advLeft(a))} to recover` : 'Recovered'}</Badge></>} actions={<><AdvancePrint side="supplier" id={a.id} /><Btn onClick={() => setSel(null)}>Close</Btn></>}>
        <div data-testid="adv-detail">
          <p className="small muted">{tf('Paid {date} · {amount}{no} · recovered at {recoveryPct}% of each bill{note}', { date: fmtDate(a.date), amount: fmtAED(a.amount), no: a.poId ? ` against ${d.pos.find(p => p.id === a.poId)?.no}` : '', recoveryPct: a.recoveryPct, note: a.note ? ` · ${a.note}` : '' })}</p>
          {server && a.uses ? <DepositUses side="supplier" id={a.id} uses={a.uses} /> : <DataTable compact cols={[{ key: 'date', label: 'Date', type: 'date' }, { key: 'bill', label: 'Bill' }, { key: 'amount', label: 'Recovered', type: 'aed', total: true }]}
            rows={a.recoveries.map(r => ({ _id: r.id, date: r.date, bill: d.bills.find(b => b.id === r.billId)?.no ?? '', amount: r.amount }))} empty="Nothing recovered yet." />}
          {advLeft(a) > 0 && <>
            <h4>{tx('Their open bills')}</h4>
            <DataTable compact cols={[
              { key: 'no', label: 'Bill' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'memo', label: 'For' }, { key: 'total', label: 'Total', type: 'aed' }, { key: 'left', label: 'Left to pay', type: 'aed' },
              { key: 'act', label: 'Recover', noSort: true, noCsv: true, render: r => canPay ? <span className="rem-acts">
                <input value={amt[String(r._id)] ?? String(r.sug)} onChange={e => setAmt({ ...amt, [String(r._id)]: e.target.value })} inputMode="decimal" aria-label={`Recover from ${r.no}`} style={{ width: 100 }} data-testid={`adv-amt-${r.no}`} />
                <Btn size="sm" variant="primary" disabled={busy} onClick={() => recover(a.id, String(r._id), Number(amt[String(r._id)] ?? r.sug))} data-testid={`adv-recover-${r.no}`}>Recover</Btn>
                <button className="link small" onClick={() => openDrawer({ kind: 'bill', id: String(r._id) })}>{tx('Open')}</button></span> : null },
            ]} rows={recoverableBills(d, a).map(b => ({ _id: b.id, no: b.no, date: b.date, memo: b.memo, total: b.total, left: Math.round((b.total - b.paid - (b.credits ?? 0)) * 100) / 100, sug: suggestedRecovery(a, b) }))} empty="No open bills from this supplier yet. When their bill is booked, recover the advance here before paying the rest." />
          </>}
        </div>
      </Section>}

      <Section title="All advances">
        <div data-testid="adv-list"><DataTable compact cols={[
          { key: 'no', label: 'Advance' }, { key: 'date', label: 'Paid', type: 'date' }, { key: 'sup', label: 'Supplier' }, { key: 'po', label: 'Order' },
          { key: 'amount', label: 'Amount', type: 'aed', total: true }, { key: 'rec', label: 'Recovered', type: 'aed', total: true }, { key: 'left', label: 'To recover', type: 'aed', total: true },
          { key: 'pct', label: 'Per bill' }, { key: 'status', label: 'Status', render: r => <span data-testid={`adv-status-${r.no}`}><StatusBadge status={String(r.status)} /></span> },
        ]} rows={list.map(x => ({ _id: x.id, status: depositStatus(x.amount, advRecovered(x)), no: x.no, date: x.date, sup: sup(x.supplierId), po: d.pos.find(p => p.id === x.poId)?.no ?? '—', amount: x.amount, rec: advRecovered(x), left: advLeft(x), pct: `${x.recoveryPct}%` }))} onRowClick={r => setSel(String(r._id))} empty="No advances paid." /></div>
      </Section>
    </div>
  )
}

/** Finance › Payment Terms: instalment templates, who is on them, and the instalments falling due. */
export function PaymentTermsPage() {
  const { idx, act, user, busy, can, server, serverAct } = useApp()
  const d = idx.data
  const t = today()
  const terms = termsList(d)
  const rows = openInstalments(d, t)
  const [edit, setEdit] = useState<{ id?: string; name: string; lines: TermLine[] } | null>(null)
  const [who, setWho] = useState<{ kind: 'customer' | 'supplier'; partyId: string; termsId: string }>({ kind: 'customer', partyId: d.customers.find(c => !c.internal)?.id ?? '', termsId: terms[0]?.id ?? '' })
  const [docSel, setDocSel] = useState<{ kind: 'invoice' | 'bill'; id: string } | null>(rows[0] ? { kind: rows[0].kind, id: rows[0].doc.id } : null)
  const [docTerms, setDocTerms] = useState(terms[0]?.id ?? '')
  const canEdit = can('finance', 'post')
  const recv = rows.filter(r => r.kind === 'invoice'), pay = rows.filter(r => r.kind === 'bill')
  const sum = (rs: typeof rows) => rs.reduce((s, r) => s + r.i.left, 0)
  const doc = docSel ? (docSel.kind === 'invoice' ? d.invoices.find(x => x.id === docSel.id) : d.bills.find(x => x.id === docSel.id)) : undefined
  const parties = who.kind === 'customer' ? d.customers.filter(c => !c.internal) : d.suppliers.filter(s => !s.internal)
  const total = edit ? edit.lines.reduce((s, l) => s + (Number(l.pct) || 0), 0) : 0
  const usedBy = (id: string) => [...d.customers, ...d.suppliers].filter(p => p.paymentTermsId === id).map(p => p.name)

  return (
    <div>
      <PageHeader title="Payment Terms" subtitle={<span className="muted">{tx('Split an invoice or bill into instalments, each with its own due date: for example 40% on invoice, 50% at 60 days and 10% retention at 180 days. Give a customer or supplier their terms once, and their new invoices or bills follow them.')}</span>}
        actions={canEdit ? <Btn variant="primary" onClick={() => setEdit({ name: '', lines: [{ label: 'On invoice', pct: 50, days: 0 }, { label: 'Balance', pct: 50, days: 30 }] })} data-testid="pt-new">New payment terms</Btn> : undefined} />
      <div className="kpis kpis-4">
        <Kpi icon={<Receipt size={18} />} label="Instalments to collect" value={fmtAED(sum(recv))} sub={`${recv.length} instalments`} />
        <Kpi icon={<CalendarClock size={18} />} label="Overdue to collect" value={fmtAED(sum(recv.filter(r => r.i.status === 'Overdue')))} sub={`${recv.filter(r => r.i.status === 'Overdue').length} instalments past due`} tone="red" testid="pt-overdue" />
        <Kpi icon={<Wallet size={18} />} label="Instalments to pay" value={fmtAED(sum(pay))} sub={`${pay.length} instalments`} />
        <Kpi icon={<HandCoins size={18} />} label="Due to pay in 30 days" value={fmtAED(sum(pay.filter(r => r.i.due <= new Date(Date.parse(t) + 30 * 86400000).toISOString().slice(0, 10))))} sub="including overdue" tone="amber" />
      </div>

      {edit && <Section title={edit.id ? `Edit ${edit.name}` : 'New payment terms'}>
        <div data-testid="pt-form">
          <div className="inline-form"><label className="tf"><span>{tx('Name')}</span><input value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} placeholder={tAttr('e.g. Contract 30 / 60 / 10')} data-testid="pt-name" /></label></div>
          {edit.lines.map((l, i) => <div key={i} className="inline-form">
            <label className="tf"><span>{tx('Instalment')}</span><input value={l.label} onChange={e => setEdit({ ...edit, lines: edit.lines.map((x, k) => k === i ? { ...x, label: e.target.value } : x) })} aria-label={`Instalment ${i + 1}`} /></label>
            <label className="tf"><span>%</span><input value={String(l.pct)} onChange={e => setEdit({ ...edit, lines: edit.lines.map((x, k) => k === i ? { ...x, pct: Number(e.target.value) || 0 } : x) })} inputMode="decimal" aria-label={`Percent ${i + 1}`} data-testid={`pt-pct-${i}`} /></label>
            <label className="tf"><span>{tx('Days after invoice')}</span><input value={String(l.days)} onChange={e => setEdit({ ...edit, lines: edit.lines.map((x, k) => k === i ? { ...x, days: Number(e.target.value) || 0 } : x) })} inputMode="numeric" aria-label={`Days ${i + 1}`} data-testid={`pt-days-${i}`} /></label>
            <button className="link small" onClick={() => setEdit({ ...edit, lines: edit.lines.filter((_, k) => k !== i) })}>{tx('Remove')}</button>
          </div>)}
          <div className="inline-form">
            <button className="link small" onClick={() => setEdit({ ...edit, lines: [...edit.lines, { label: '', pct: 0, days: (edit.lines[edit.lines.length - 1]?.days ?? 0) + 30 }] })} data-testid="pt-add-line">{tx('Add an instalment')}</button>
            <span className={`small ${Math.abs(total - 100) < 0.001 ? 'muted' : 'text-red'}`}>{tf('Adds up to {total}%{total2}', { total, total2: Math.abs(total - 100) < 0.001 ? '' : ' ' + tx('(must be 100%)') })}</span>
            <Btn variant="primary" disabled={busy} onClick={() => { if (server) { void serverAct(() => termsOnServer(edit), 'Payment terms saved.').then(r => { if (r) setEdit(null) }); return } if (act(dd => { saveTerms(dd, edit, user.id) }, 'Payment terms saved.')) setEdit(null) }} data-testid="pt-save">Save terms</Btn><Btn onClick={() => setEdit(null)}>Cancel</Btn>
          </div>
        </div>
      </Section>}

      <Section title="Terms">
        <div data-testid="pt-list"><DataTable compact cols={[
          { key: 'name', label: 'Name' }, { key: 'lines', label: 'Instalments' }, { key: 'used', label: 'Default for' },
          { key: 'act', label: '', noSort: true, noCsv: true, render: r => canEdit ? <><button className="btn btn-sm btn-edit" onClick={() => { const x = terms.find(y => y.id === r._id)!; setEdit({ id: x.id, name: x.name, lines: x.lines.map(l => ({ ...l })) }) }}>{tx('Edit')}</button>{server && <> <DeleteRecord lazy type="payment_terms" id={String(r._id)} /></>}</> : null },
        ]} rows={terms.map(x => ({ _id: x.id, name: x.name, lines: x.lines.map(l => `${l.pct}% ${l.days ? `at ${l.days} days` : 'on invoice'}`).join(' · '), used: usedBy(x.id).join(', ') || '—' }))} empty="No payment terms yet." /></div>
        {canEdit && <div className="inline-form" data-testid="pt-assign">
          <label className="tf"><span>{tx('Give')}</span><select value={who.kind} onChange={e => { const k = e.target.value as 'customer' | 'supplier'; setWho({ ...who, kind: k, partyId: (k === 'customer' ? d.customers.filter(c => !c.internal) : d.suppliers.filter(s => !s.internal))[0]?.id ?? '' }) }}><option value="customer">{tx('customer')}</option><option value="supplier">{tx('supplier')}</option></select></label>
          <label className="tf"><span>{tx('Company')}</span><WrapSelect value={who.partyId} onChange={e => setWho({ ...who, partyId: e.target.value })} data-testid="pt-party" data-rec-kind={who.kind}>{parties.map(p => <option key={p.id} value={p.id}>{p.name}{p.paymentTermsId ? ` (${terms.find(x => x.id === p.paymentTermsId)?.name})` : ''}</option>)}</WrapSelect></label>
          <label className="tf"><span>{tx('Terms')}</span><select value={who.termsId} onChange={e => setWho({ ...who, termsId: e.target.value })} data-testid="pt-party-terms"><option value="">{tx('None: use their credit days')}</option>{terms.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
          <Btn disabled={busy} onClick={() => server ? void serverAct(() => partyTermsOnServer(who.kind, who.partyId, who.termsId), 'Saved. Their new invoices or bills follow these terms.') : act(dd => assignTerms(dd, who.kind, who.partyId, who.termsId, user.id), 'Saved. Their new invoices or bills follow these terms.')} data-testid="pt-assign-save">Save</Btn>
        </div>}
      </Section>

      {doc && <Section title={<>{doc.no} · {docSel!.kind === 'invoice' ? d.customers.find(c => c.id === (doc as { customerId: string }).customerId)?.name : d.suppliers.find(s => s.id === (doc as { supplierId: string }).supplierId)?.name}</>} actions={<Btn onClick={() => setDocSel(null)}>Close</Btn>}>
        <div data-testid="pt-schedule">
          <p className="small muted">{tf('{kind} dated {date} · total {total} · {name}{advanceRecovered}', { kind: tx(docSel!.kind === 'invoice' ? 'Invoice' : 'Bill'), date: fmtDate(doc.date), total: fmtAED(doc.total), name: doc.termsId ? terms.find(x => x.id === doc.termsId)?.name ?? '' : tx('no instalment terms'), advanceRecovered: 'advanceRecovered' in doc && doc.advanceRecovered ? ` · ${fmtAED(doc.advanceRecovered)} set off from an advance` : '' })}</p>
          <DataTable compact cols={[
            { key: 'label', label: 'Instalment' }, { key: 'pct', label: '%', type: 'num' }, { key: 'due', label: 'Due', type: 'date' }, { key: 'amount', label: 'Amount', type: 'aed', total: true },
            { key: 'paid', label: 'Paid', type: 'aed', total: true }, { key: 'left', label: 'Left', type: 'aed', total: true }, { key: 'status', label: 'Status', render: r => <Badge tone={sTone(String(r.status))}>{String(r.status)}</Badge> },
          ]} rows={schedule(d, doc, t).map((i, n) => ({ _id: String(n), ...i }))} />
          {canEdit && doc.paid === 0 && <div className="inline-form">
            <label className="tf"><span>{tx('Change terms')}</span><select value={docTerms} onChange={e => setDocTerms(e.target.value)} data-testid="pt-doc-terms">{terms.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
            <Btn disabled={busy} onClick={() => server ? void serverAct(() => docTermsOnServer(docSel!.kind, doc.id, docTerms), 'Terms applied. The due date is now the last instalment.') : act(dd => applyTermsTo(dd, docSel!.kind, doc.id, docTerms, user.id), 'Terms applied. The due date is now the last instalment.')} data-testid="pt-doc-apply">{tf('Apply to {no}', { no: doc.no })}</Btn>
          </div>}
        </div>
      </Section>}

      <Section title="Instalments not yet paid" actions={<span className="small muted">{tx('Money paid is applied to the earliest instalment first.')}</span>}>
        <div data-testid="pt-due"><DataTable compact cols={[
          { key: 'due', label: 'Due', type: 'date' }, { key: 'dir', label: 'Type' }, { key: 'no', label: 'Document' }, { key: 'party', label: 'Customer / supplier' }, { key: 'inst', label: 'Instalment' },
          { key: 'left', label: 'Left', type: 'aed', total: true }, { key: 'status', label: 'Status', render: r => <Badge tone={sTone(String(r.status))}>{String(r.status)}</Badge> },
        ]} rows={rows.map(r => ({ _id: `${r.doc.id}-${r.n}`, kind: r.kind, id: r.doc.id, due: r.i.due, dir: r.kind === 'invoice' ? 'To collect' : 'To pay', no: r.doc.no, party: r.party, inst: `${r.n} of ${r.of}: ${r.i.label}`, left: r.i.left, status: r.i.status }))}
          onRowClick={r => setDocSel({ kind: r.kind as 'invoice' | 'bill', id: String(r.id) })} empty="No instalments open. Give a customer or supplier payment terms above." /></div>
      </Section>
    </div>
  )
}
