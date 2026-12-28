import { NotesButton, useNoteCounts } from '../components/DocNotes'
/* The parts of a customer's or supplier's page that belong to one side or need their own data: deals, contacts and
 * conversations, the rating from their history, and the link to the same company on the other side. */
import { tAttr } from '../lib/i18n'
import { useState } from 'react'
import { SuggestionPanel } from '../components/Suggestions'
import { CustomerSummary } from '../components/CrmWriting'
import { ContactEdit } from '../components/ContactFields'
import { ConversationPanel } from '../components/Conversation'
import { CustomerTickets } from './Tickets'
import { ActivityPanel } from './Crm'
import { GradeChip, useCustomerRating } from './PartyRating'
import { stageLabel } from '../lib/stages'
import { t as tx, tf } from '../lib/i18n'
import { counterpartWords, supplierRatingLine } from '../lib/partyWords'
import { linkPartyOnServer, unlinkPartyOnServer, contraOnServer } from '../lib/server'
import { linkCounterpart, netBalance, postContra, unlinkCounterpart } from '../lib/counterparts'
import { scorecards } from '../lib/quality'
import { dealValue } from '../lib/engine'
import { contacts } from '../lib/crm'
import { useApp } from '../lib/store'
import { WrapSelect } from '../components/MasterSelect'
import { Field, KV, Modal, Section, StatusBadge } from '../components/ui'
import { Btn } from './common'
import { cx, fmtAED, fmtDate, today } from '../lib/util'

/** On a customer: its people, deals and the activity timeline (Zoho-style account view). */
export function CustomerCrm({ id }: { id: string }) {
  const [fix, setFix] = useState<ReturnType<typeof contacts>[number] | null>(null)
  const { idx, openDrawer, can } = useApp()
  const people = contacts(idx.data).filter(c => c.partyType === 'customer' && c.partyId === id)
  const deals = idx.data.deals.filter(x => x.customerId === id).sort((a, b) => b.created.localeCompare(a.created))
  return <>
    <SuggestionPanel about={{ kind: 'customer', id }} />
    <CustomerSummary about={{ kind: 'customer', id }} />
    <Section title={tf('Deals ({n})', { n: deals.length })}>
      {deals.length ? <table className="dt"><thead><tr><th>{tx('Deal')}</th><th>{tx('Stage')}</th><th>{tx('Owner')}</th><th>{tx('Expected close')}</th><th className="num">{tx('Value')}</th></tr></thead>
        <tbody>{deals.slice(0, 10).map(x => <tr key={x.id} className="clickable" onClick={() => openDrawer({ kind: 'deal', id: x.id })}><td className="link">{x.no} · {x.title}</td><td><StatusBadge status={stageLabel(idx.data, x.stage)} /></td><td>{x.owner}</td><td>{fmtDate(x.expectedClose)}</td><td className="num">{fmtAED(dealValue(x))}</td></tr>)}</tbody></table>
        : <p className="muted small">{tx('No deals yet.')}</p>}
    </Section>
    <Section title={tf('Contacts ({n})', { n: people.length })}>
      {people.length ? <ul className="plain">{people.map(c => <li key={c.id}><b>{c.name}</b>{c.role ? `, ${c.role}` : ''}{c.primary ? ' · main contact' : ''} · {c.phone || c.email}{c.lastContact ? ` · last contact ${fmtDate(c.lastContact)}` : ''}{can('crm', 'create') && <> <button type="button" className="btn btn-sm btn-edit" onClick={() => setFix(c)} data-testid={`cust-con-edit-${c.id}`}>Edit</button></>}</li>)}</ul> : <p className="muted small">{tx('No contacts yet. Add them under Masters › Contacts.')}</p>}
    </Section>
    <ActivityPanel kind="customer" id={id} />
    <CustomerTickets id={id} />
    <ConversationPanel about={{ kind: 'customer', id }} />
    {fix && <ContactEdit c={fix} onClose={() => setFix(null)} />}
  </>
}
/** Customer rating from their own history: grade, score parts and what to do. */
export function CustomerRatingSection({ id }: { id: string }) {
  const r = useCustomerRating(id)
  if (!r) return null
  const parts: [string, number, number][] = [['Pays on time', r.parts.onTime, 40], ['Nothing long overdue', r.parts.overdue, 25], ['Margin', r.parts.margin, 20], ['Few returns', r.parts.returns, 10], ['Buys regularly', r.parts.regular, 5]]
  return <Section title="Rating from their history">
    <div data-testid="party-rating">
      <p><GradeChip r={r} /> <span className="small">{r.advice}</span></p>
      {r.invoices > 0 && r.parts.onTime + r.parts.overdue + r.parts.regular > 0 && <table className="dt compact-table"><tbody>{parts.map(([l, v, max]) => <tr key={l}><td>{l}</td><td className="num">{v} / {max}</td></tr>)}<tr><td><b>Score</b></td><td className="num"><b>{r.score} / 100</b></td></tr></tbody></table>}
      <p className="small muted">{r.invoices} invoice{r.invoices === 1 ? '' : 's'}{r.paidOnTimePct !== null ? ` · ${r.paidOnTimePct}% paid on time` : ''}{r.avgDaysLate ? ` · on average ${Math.round(r.avgDaysLate)} days late` : ''}{r.marginPct !== null ? ` · margin ${r.marginPct}%` : ''}{r.returnsPct ? ` · returns ${r.returnsPct}%` : ''}</p>
      {r.reasons.length > 0 && <ul className="plain small">{r.reasons.map(x => <li key={x}>{x}</li>)}</ul>}
    </div>
  </Section>
}
export function SupplierRatingSection({ id }: { id: string }) {
  const { idx } = useApp()
  const c = scorecards(idx.data).find(x => x.supplierId === id)
  return <Section title="Rating from their history">
    <div data-testid="party-rating">{c ? <p><span className={cx('pchip grade-chip', c.grade === 'D' ? 'grade-neg' : c.grade === 'C' ? 'grade-warn' : 'grade-pos')} data-testid="grade-chip">{tf('Rated {grade} · {score}', { grade: c.grade, score: c.score })}</span> <span className="small">{supplierRatingLine(c)}</span></p>
      : <p className="small muted">{tx('No purchase orders in the last 12 months, so no rating yet.')}</p>}</div>
  </Section>
}

/** A customer that is also a supplier: link the two records, one combined balance, and set one off against the other. */
export function CounterpartSection({ type, id }: { type: 'customers' | 'suppliers'; id: string }) {
  const { idx, act, user, can, openDrawer, server, serverAct } = useApp()
  const d = idx.data
  const p = d[type].find(x => x.id === id)!
  // on the server, linking creates or changes a record on both sides, so it needs create rights for customers and for suppliers
  const canLink = server ? (can('crm', 'create') || can('sales', 'create')) && (can('crm', 'create') || can('procurement', 'create')) : can('crm', 'create')
  const otherType = type === 'customers' ? 'suppliers' : 'customers'
  const otherLabel = otherType === 'suppliers' ? 'supplier' : 'customer'
  const nb = netBalance(d, type, id)
  const [linkOpen, setLinkOpen] = useState(false)
  const [linkTo, setLinkTo] = useState('')
  const [setOff, setSetOff] = useState<{ amount: string; date: string; note: string } | null>(null)
  const sameName = d[otherType].filter(x => !x.counterpartId && x.name.trim().toLowerCase() === p.name.trim().toLowerCase())
  const contras = (d.contras ?? []).filter(c => nb && c.customerId === nb.customer.id)
  const contraNotes = useNoteCounts('contra', contras.map(c => c.id))
  // round 8: said in the reader's language (the supplier panel read English in Arabic)
  const cpw = counterpartWords(otherType)
  if (!nb) return <Section title={tx(cpw.ask)}>
    <p className="small muted">{tf(cpw.why, { name: p.name })}</p>
    {sameName.length > 0 && <p className="small" data-testid="cp-hint">{tx(cpw.same)} <b>{sameName[0].code} · {sameName[0].name}</b>.</p>}
    {canLink && !linkOpen && <Btn onClick={() => { setLinkTo(sameName[0]?.id ?? ''); setLinkOpen(true) }} data-testid="cp-link">{tx(cpw.also)}</Btn>}
    {linkOpen && <Modal title={cpw.also} onClose={() => setLinkOpen(false)} actions={<>
      <Btn onClick={() => setLinkOpen(false)}>Cancel</Btn>
      <Btn variant="primary" data-testid="cp-link-save" onClick={() => { if (server) { const nm = d[otherType].find(x => x.id === linkTo)?.name; void serverAct(() => linkPartyOnServer(type, id, linkTo || undefined), () => linkTo ? `Linked to the ${otherLabel} ${nm}.` : `${otherLabel[0].toUpperCase() + otherLabel.slice(1)} record created and linked.`).then(r => { if (r) setLinkOpen(false) }); return } let o = ''; if (act(dd => { o = linkCounterpart(dd, type, id, user.id, linkTo || undefined).name }, () => linkTo ? `Linked to the ${otherLabel} ${o}.` : `${otherLabel[0].toUpperCase() + otherLabel.slice(1)} record created and linked.`)) setLinkOpen(false) }}>Link</Btn></>}>
      <Field label={`${otherLabel[0].toUpperCase() + otherLabel.slice(1)} record`} helpId="linked-party-record"><WrapSelect value={linkTo} onChange={e => setLinkTo(e.target.value)} data-testid="cp-link-to">
        <option value="">Create a new {otherLabel} with the same details</option>
        {d[otherType].filter(x => !x.counterpartId).map(x => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}</WrapSelect></Field>
    </Modal>}
  </Section>
  const other = type === 'customers' ? nb.supplier : nb.customer
  return <Section title={tx(cpw.combined)}>
    <div data-testid="cp-balance">
      <p className="small">{tx(cpw.linked)} <button className="link" onClick={() => openDrawer({ kind: 'party', type: otherType, id: other.id })} data-testid="cp-open">{other.code} · {other.name}</button></p>
      <KV items={[['They owe us (receivable)', fmtAED(nb.receivable)], ['We owe them (payable)', fmtAED(nb.payable)], ['Net', <b key="n" data-testid="cp-net">{nb.summary}</b>]]} />
      <div className="inline-form">
        {can('finance', 'post') && nb.canSetOff > 0.005 && <Btn variant="primary" onClick={() => setSetOff({ amount: String(nb.canSetOff), date: today(), note: '' })} data-testid="cp-contra">Set off {fmtAED(nb.canSetOff)}</Btn>}
        {canLink && contras.length === 0 && <button className="link small" onClick={() => server ? void serverAct(() => unlinkPartyOnServer(type, id), 'Unlinked.') : act(dd => unlinkCounterpart(dd, type, id, user.id), 'Unlinked.')} data-testid="cp-unlink">{tx('Unlink')}</button>}
      </div>
      {contras.length > 0 && <table className="dt compact-table" data-testid="cp-contras"><thead><tr><th>{tx('Contra')}</th><th>{tx('Date')}</th><th className="num">{tx('Amount')}</th><th>{tx('Journal')}</th>{server && <th />}</tr></thead>
        <tbody>{contras.map(c => <tr key={c.id}><td>{c.no}</td><td>{fmtDate(c.date)}</td><td className="num">{fmtAED(c.amount)}</td><td>{c.journalNo ?? d.journals.find(j => j.id === c.journalId)?.no}</td>{server && <td><NotesButton kind="contra" id={c.id} no={c.no} count={contraNotes[c.id]} /></td>}</tr>)}</tbody></table>}
    </div>
    {setOff && <Modal title="Set off receivable against payable" onClose={() => setSetOff(null)} actions={<>
      <Btn onClick={() => setSetOff(null)}>Cancel</Btn>
      <Btn variant="primary" data-testid="cp-contra-save" onClick={() => { if (server) { void serverAct(() => contraOnServer({ partyId: nb.customer.id, amount: Number(setOff.amount), date: setOff.date, notes: setOff.note }), r => `Contra ${r.docNo} posted: AED ${Number(r.amount).toFixed(2)} set off.`).then(r => { if (r) setSetOff(null) }); return } let no = ''; if (act(dd => { no = postContra(dd, { customerId: nb.customer.id, amount: Number(setOff.amount), date: setOff.date, note: setOff.note }, user.id).no }, () => `Contra ${no} posted: AED ${Number(setOff.amount).toFixed(2)} set off.`)) setSetOff(null) }}>Post contra</Btn></>}>
      <p className="small">Clears the oldest invoices of {nb.customer.name} against the oldest bills of {nb.supplier.name}, and posts Dr Accounts Payable, Cr Accounts Receivable. At most {fmtAED(nb.canSetOff)}.</p>
      <Field label="Amount (AED)"><input type="number" min={0} max={nb.canSetOff} step={0.01} value={setOff.amount} onChange={e => setSetOff({ ...setOff, amount: e.target.value })} data-testid="cp-contra-amount" /></Field>
      <Field label="Date"><input type="date" value={setOff.date} onChange={e => setSetOff({ ...setOff, date: e.target.value })} /></Field>
      <Field label="Note"><input value={setOff.note} onChange={e => setSetOff({ ...setOff, note: e.target.value })} placeholder={tAttr('e.g. Agreed with their accounts team')} /></Field>
    </Modal>}
  </Section>
}
