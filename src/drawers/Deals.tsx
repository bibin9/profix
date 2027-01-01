import { SuggestionPanel } from '../components/Suggestions'
import { CustomerSummary } from '../components/CrmWriting'
import { ConversationPanel } from '../components/Conversation'
import { ItemCols, ItemHeads } from '../components/ItemFacts'
import { ItemLink } from '../components/ProfileLink'
import { t as tx, tf, tAttr } from '../lib/i18n'
import { useState, type ReactNode } from 'react'
import { MasterSelect } from '../components/MasterSelect'
import { VAT_LABEL } from '../lib/server'
import { FileText, Trophy, FileSignature, Pencil, ThumbsDown } from 'lucide-react'
import { ActivityPanel } from './Crm'
import { History } from '../components/Approvals'
import { LEAD_SOURCES, LOST_REASONS, contacts, dealQuietDays, liveQuote, loseDeal, quoteDeal, updateDeal } from '../lib/crm'
import { useApp } from '../lib/store'
import { convertDealOnServer, dealOnServer, dealStageOnServer, quotationOnServer } from '../lib/server'
import { allowedCurrencies, fmtFx } from '../lib/currency'
import { CurrencyPicker, FxTotal, fxOfPick, fxPick, pickRate, type FxPick } from './Fx'
import { createDeal, moveDeal, convertDeal, dealValue, VAT_RATE } from '../lib/engine'
import { priceFor } from '../lib/engine'
import { boardStages, openStages, stageLabel, stageProb } from '../lib/stages'
import { BranchField, firstStore, OwnerField, useBranchName, useMeAsOwner, type BranchPick, type OwnerPick } from '../components/CrmFields'
import { type DealStage } from '../lib/types'
import { Drawer, Field, KV, Section, Badge } from '../components/ui'
import { Btn, LineEditor, Actions, type EditLine, lineUnit, QtyShown } from './common'
import { addDays, currencyCode, fmtAED, fmtDate, round2, today, cx } from '../lib/util'
import { PartyRating } from './PartyRating'

export function DealView({ id }: { id: string }) {
  const { idx, act, openDrawer, busy, user, server, serverAct, can } = useApp()
  const d = idx.data.deals.find(x => x.id === id)
  const branchName = useBranchName()
  const [lose, setLose] = useState<string | null>(null)
  const [edit, setEdit] = useState<null | { title: string; owner: string; ownerId?: string; expectedClose: string; amount: number; nextStep: string; contactId: string }>(null)
  if (!d) return <Drawer title="Deal not found"><p>This deal no longer exists.</p></Drawer>
  const quote = d.quoteId ? idx.data.quotations.find(q => q.id === d.quoteId) : undefined
  // declined, a quotation is over and another may be made; until then the deal goes on through it
  const live = liveQuote(idx.data, d), quiet = dealQuietDays(idx.data, d)
  const memberNames = (d.members ?? []).map(m => idx.data.crmSetup?.colleagues?.find(c => c.id === m)?.name ?? tx('Another user')).join(', ')
  const contact = d.contactId ? contacts(idx.data).find(c => c.id === d.contactId) : undefined
  const people = contacts(idx.data).filter(c => c.partyType === 'customer' && c.partyId === d.customerId)
  const cust = idx.customers.get(d.customerId)
  const value = dealValue(d)
  const so = d.soId ? idx.data.salesOrders.find(s => s.id === d.soId) : undefined
  const convert = (markWon: boolean) => {
    if (server) return void serverAct(() => convertDealOnServer({ id: d.id, customerId: d.customerId, wh: d.wh, lines: d.lines }), r => `${d.no} won and converted into sales order ${r.docNo}.`)
      .then(r => { if (r) openDrawer({ kind: 'so', id: r.id }, true) })
    let soId = ''
    if (act(x => { if (markWon) moveDeal(x, d.id, 'Won'); soId = convertDeal(x, d.id).id }, `${d.no} won and converted into a sales order.`)) openDrawer({ kind: 'so', id: soId }, true)
  }
  const makeQuote = () => {
    if (server) {
      const branchId = idx.whs.get(d.wh)?.branchId ?? d.branchId
      if (!branchId) return
      return void serverAct(() => quotationOnServer({ customerId: d.customerId, branchId, wh: d.wh, lines: d.lines, fx: d.fx, draft: true, dealId: d.id }), r => `Draft quotation ${r.docNo} prepared from the deal.`).then(r => { if (r) openDrawer({ kind: 'quote', id: r.id }) })
    }
    let qid = ''; if (act(x => { qid = quoteDeal(x, d.id, user.id).id }, 'Draft quotation prepared from the deal.')) openDrawer({ kind: 'quote', id: qid })
  }
  return (
    <Drawer wide del={{ type: 'deal', id: d.id }} edit={<>{server && !d.soId && <Btn perm={['crm', 'create']} icon={<Pencil size={16} />} onClick={() => openDrawer({ kind: 'deal-edit', id: d.id }, true)} data-testid="deal-edit">Edit</Btn>}{!server && !d.soId && <Btn perm={['crm', 'create']} icon={<Pencil size={16} />} onClick={() => setEdit({ title: d.title, owner: d.owner, expectedClose: d.expectedClose, amount: d.amount ?? value, nextStep: d.nextStep ?? '', contactId: d.contactId ?? '' })} data-testid="deal-edit">Edit</Btn>}</>} title={<>{d.no} · {d.title} <Badge tone={d.stage === 'Won' ? 'green' : d.stage === 'Lost' ? 'red' : 'blue'}>{stageLabel(idx.data, d.stage)}</Badge>{quiet > 0 && <> <Badge tone="amber">{tf('Inactive for {n} days', { n: quiet })}</Badge></>}</>}
      subtitle={<>{cust?.name} · owner {d.owner} {d.noStore ? '' : <> · ships from {idx.whs.get(d.wh)?.name ?? tx('another branch\'s store')}</>}</>}
      footer={<Actions>
        {!d.soId && d.stage !== 'Lost' && !live && d.lines.length > 0 && <Btn perm={['sales', 'create']} icon={<FileSignature size={16} />} disabled={busy} data-testid="deal-quote" onClick={makeQuote}>Create quotation</Btn>}
        {quote && <Btn icon={<FileSignature size={16} />} onClick={() => openDrawer({ kind: 'quote', id: quote.id })} data-testid="deal-open-quote">{tf('Open {no}', { no: quote.no })}</Btn>}
        {!d.soId && d.stage !== 'Lost' && d.stage !== 'Won' && <Btn perm={['crm', 'post']} variant="ghost" icon={<ThumbsDown size={16} />} onClick={() => setLose(LOST_REASONS[0])} data-testid="deal-lose">Mark lost</Btn>}
        {!d.soId && !live && d.stage !== 'Lost' && d.lines.length > 0 && <Btn perm={['crm', 'post']} variant="primary" disabled={busy} icon={d.stage === 'Won' ? <FileText size={16} /> : <Trophy size={16} />} data-testid="deal-convert" onClick={() => convert(d.stage !== 'Won')}>{d.stage === 'Won' ? 'Create sales order' : 'Mark won and create sales order'}</Btn>}
        {so && <Btn icon={<FileText size={16} />} onClick={() => openDrawer({ kind: 'so', id: so.id })}>{tf('Open {no}', { no: so.no })}</Btn>}
        {cust && <Btn variant="ghost" onClick={() => openDrawer({ kind: 'party', type: 'customers', id: cust.id })}>Open customer</Btn>}
      </Actions>}>
      <KV items={[['Deal value', <b key="v">{fmtAED(value)}{!d.lines.length && <span className="muted small"> estimate</span>}</b>], ['Probability', `${Math.round(stageProb(idx.data, d.stage) * 100)}%`], ...(d.fx ? [[tf('Value in {cur}', { cur: d.fx.currency }), <span key="fx" data-testid="deal-fx">{fmtFx(round2(value / d.fx.rate), d.fx.currency)}</span>] as [string, ReactNode]] : []), ['Weighted', fmtAED(value * stageProb(idx.data, d.stage))], ['Expected close', fmtDate(d.expectedClose)], ['Created', fmtDate(d.created)], ['Customer stage', cust?.stage ?? '—'],
        ...(server ? [['Branch', branchName(d.branchId)] as [string, string]] : []), ['Source', d.source ?? '—'], ['Contact', contact ? `${contact.name}${contact.role ? `, ${contact.role}` : ''}` : '—'], ['Next step', d.nextStep ?? '—'], ...(d.competitor ? [['Competitor', d.competitor] as [string, string]] : []), ...(memberNames ? [['Also working on it', memberNames] as [string, string]] : []), ...(d.lostReason ? [['Lost because', d.lostReason] as [string, string]] : []), ...(quote ? [['Quotation', `${quote.no} · ${quote.status}`] as [string, string]] : [])]} />
      {live && !d.soId && d.stage !== 'Lost' && <p className="info-note" data-testid="deal-quoted">{tf('Quotation {no} is with this deal. When the customer accepts it, the deal is won and its sales order is made.', { no: live.no })}</p>}
      {lose !== null && <Section title="Why was the deal lost?">
        <div className="inline-form"><select value={lose} onChange={e => setLose(e.target.value)} data-testid="deal-lose-reason">{LOST_REASONS.map(r => <option key={r}>{r}</option>)}</select>
          <Btn variant="danger" disabled={busy} onClick={() => { if (server) { void serverAct(() => dealStageOnServer(d.id, 'Lost', lose), `${d.no} marked lost.`).then(r => { if (r !== undefined) setLose(null) }); return } if (act(x => loseDeal(x, d.id, lose, user.id), `${d.no} marked lost.`)) setLose(null) }} data-testid="deal-lose-save">Mark lost</Btn><Btn variant="ghost" onClick={() => setLose(null)}>Cancel</Btn></div>
      </Section>}
      {edit && <Section title="Edit deal" className="card pad">
        <div className="form-grid">
          <Field label="Title" wide><input value={edit.title} onChange={e => setEdit({ ...edit, title: e.target.value })} data-testid="deal-edit-title" /></Field>
          <OwnerField value={edit} onChange={o => setEdit({ ...edit, owner: o.owner, ownerId: o.ownerId })} testid="deal-edit-owner" />
          <Field label="Expected close"><input type="date" value={edit.expectedClose} onChange={e => setEdit({ ...edit, expectedClose: e.target.value })} /></Field>
          {!d.lines.length && <Field label="Estimated amount (AED)"><input type="number" min={0} step={500} value={edit.amount} onChange={e => setEdit({ ...edit, amount: Number(e.target.value) })} data-testid="deal-edit-amount" /></Field>}
          <Field label="Contact"><select value={edit.contactId} onChange={e => setEdit({ ...edit, contactId: e.target.value })}><option value="">{tx('None')}</option>{people.map(c => <option key={c.id} value={c.id}>{c.name}{c.role ? `, ${c.role}` : ''}</option>)}</select></Field>
          <Field label="Next step" wide><input value={edit.nextStep} onChange={e => setEdit({ ...edit, nextStep: e.target.value })} placeholder={tAttr('e.g. Send revised quote by Thursday')} data-testid="deal-edit-next" /></Field>
        </div>
        <div className="inline-form"><Btn variant="primary" disabled={busy} onClick={() => { if (act(x => updateDeal(x, d.id, edit, user.id), 'Deal saved.')) setEdit(null) }} data-testid="deal-edit-save">Save</Btn><Btn variant="ghost" onClick={() => setEdit(null)}>Cancel</Btn></div>
      </Section>}
      <Section title="Stage">
        <div className="stepper" role="group" aria-label={tAttr('Deal stage')}>
          {[...boardStages(idx.data), ...(boardStages(idx.data).some(x => x.key === d.stage) ? [] : [{ key: d.stage, label: stageLabel(idx.data, d.stage) }])].map(({ key: s, label }) => <button key={s} disabled={!!d.soId || busy || !can('crm', 'post')} className={cx(d.stage === s && 'on', s === 'Lost' && 'lost')} aria-pressed={d.stage === s}
            onClick={() => server ? void serverAct(() => dealStageOnServer(d.id, s), `${d.no} moved to ${label}.`) : act(x => moveDeal(x, d.id, s), `${d.no} moved to ${label}.`)}>{label}</button>)}
        </div>
        {d.soId && <p className="small">Converted into <b>{so?.no}</b>. The deal is closed; deliver the order from Sales.</p>}
      </Section>
      {!d.soId && <SuggestionPanel about={{ kind: 'deal', id: d.id }} />}
      <CustomerSummary about={{ kind: 'deal', id: d.id }} />
      <ActivityPanel kind="deal" id={d.id} />
      <ConversationPanel about={{ kind: 'deal', id: d.id }} />
      {d.lines.length > 0 ? <Section title="Quoted lines">
        <table className="dt dt-stack"><thead><tr><th>{tx('Item')}</th><ItemHeads /><th className="num">{tx('Qty')}</th><th className="num">{tx('Unit price')}</th><th className="num">{tx('Line total')}</th></tr></thead>
          <tbody>{d.lines.map((l, i) => <tr key={i}><td className="nm-cell"><ItemLink sku={l.sku} /> <span className="muted">{idx.items.get(l.sku)?.name}</span></td><ItemCols sku={l.sku} desc={l.desc} /><td data-stack-label={tx('Qty')} className="num"><QtyShown sku={l.sku} qty={l.qty} uom={l.uom} mix={l.mix} /></td><td data-stack-label={tx('Unit price')} className="num">{fmtAED(l.price)}</td><td data-stack-label={tx('Line total')} className="num">{fmtAED(l.qty * l.price)}</td></tr>)}</tbody></table>
        <div className="totals"><span>{tx('Net')} {fmtAED(value)}</span><span>{VAT_LABEL} {fmtAED(value * VAT_RATE)}</span><b>{tx('Total')} {fmtAED(value * (1 + VAT_RATE))}</b></div>
      </Section> : <Section title="Items"><p className="muted small">{server ? tx('No item lines yet: the value is an estimate. Click Edit to add the items, then create the quotation.') : 'No item lines yet: the value is an estimate. Add the items when you prepare the quotation (Sales › Quotations › New quotation for this customer).'}</p></Section>}
      <Section title="Stage history">
        <ul className="plain">{[...d.history].reverse().map((h, i) => <li key={i}>{fmtDate(h.date)} · {stageLabel(idx.data, h.stage)}</li>)}</ul>
      </Section>
      <History docId={d.id} kind="deal" />
    </Drawer>
  )
}

/** A new deal, or (server) every detail of one that is still open. */
export function DealNew({ preset, editId }: { preset?: { stage?: string; customerId?: string }; editId?: string }) {
  const { idx, act, openDrawer, prefs, server, serverAct, busy } = useApp()
  const was = editId ? idx.data.deals.find(x => x.id === editId) : undefined
  const me = useMeAsOwner(), stages = openStages(idx.data)
  const [f, setF] = useState(() => was ? { title: was.title, customerId: was.customerId, owner: was.owner, ownerId: was.ownerId, branchId: (was.branchId ?? null) as BranchPick, stage: was.stage, expectedClose: was.expectedClose, wh: was.noStore ? '' : was.wh, source: was.source ?? '', nextStep: was.nextStep ?? '', contactId: was.contactId ?? '', competitor: was.competitor ?? '' }
    : { title: '', customerId: preset?.customerId ?? '', ...me as OwnerPick, branchId: undefined as BranchPick, stage: (preset?.stage ?? stages[0].key) as DealStage, expectedClose: addDays(today(), 30), wh: firstStore(idx.data.warehouses, prefs.warehouse), source: 'Referral', nextStep: '', contactId: '', competitor: '' })
  // the copy that was opened: a save over someone else's change is refused, not written over it
  const [from] = useState(() => was && { id: was.id, version: was.version ?? 1 })
  const [members, setMembers] = useState<string[]>(was?.members ?? [])
  const [mode, setMode] = useState<'items' | 'amount'>(was && !was.lines.length ? 'amount' : 'items')
  const [fxp, setFxp] = useState<FxPick>(() => was ? (was.fx ? { currency: was.fx.currency, rate: String(was.fx.rate) } : { currency: currencyCode(), rate: '' }) : fxPick(idx.data, idx.data.customers.find(c => c.id === preset?.customerId)?.currency, today()))
  const rate = pickRate(fxp), foreign = fxp.currency !== currencyCode()
  // typed in the deal's currency, kept in the company's own (as a quotation's prices are)
  const [amount, setAmount] = useState(() => was?.amount ? round2(was.amount / (was.fx?.rate || 1)) : 0)
  const [lines, setLines] = useState<EditLine[]>(() => was?.lines.map(l => ({ sku: l.sku, qty: l.qty, amount: l.price, ...lineUnit(l) })) ?? [])
  if (editId && (!was || was.soId)) return <Drawer title={was ? was.no : 'Deal not found'}><p>{tx(was ? 'This deal became a sales order and is closed.' : 'This deal no longer exists.')}</p></Drawer>
  const value = mode === 'amount' ? round2(amount * (rate || 0)) : round2(lines.reduce((s, l) => s + l.qty * (l.amount ?? 0), 0))
  const body = () => ({ amount: mode === 'amount' ? value : undefined, lines: mode === 'amount' ? [] : lines.map(l => ({ sku: l.sku, qty: l.qty, price: l.amount ?? 0, ...lineUnit(l) })), fx: fxOfPick(fxp), competitor: f.competitor.trim() })
  const save = () => {
    if (server) return void serverAct(() => dealOnServer({ ...f, ...body(), members }, from), r => (was ? `Deal ${r.docNo} saved.` : `Deal ${r.docNo} added to the pipeline.`))
      .then(r => { if (r) openDrawer({ kind: 'deal', id: r.id }, true) })
    let id = ''; if (act(d => { const b = body(), x = createDeal(d, { title: f.title, customerId: f.customerId, owner: f.owner, stage: f.stage, expectedClose: f.expectedClose, wh: f.wh, source: f.source, nextStep: f.nextStep, contactId: f.contactId || undefined, amount: b.amount, lines: b.lines }); if (b.fx) x.fx = b.fx; if (b.competitor) x.competitor = b.competitor; id = x.id }, 'Deal added to the pipeline.')) openDrawer({ kind: 'deal', id }, true) }
  const people = contacts(idx.data).filter(c => c.partyType === 'customer' && c.partyId === f.customerId)
  const colleagues = (idx.data.crmSetup?.colleagues ?? []).filter(c => c.id !== f.ownerId)
  const setCustomer = (v: string) => { setF(x => ({ ...x, customerId: v, contactId: '' })); setFxp(fxPick(idx.data, idx.data.customers.find(c => c.id === v)?.currency, today())) }
  const stores = idx.data.warehouses, awayStore = !!f.wh && !stores.some(w => w.id === f.wh)
  return (
    <Drawer wide title={was ? <>Edit {was.no}</> : 'New pipeline deal'} subtitle={was ? idx.customers.get(was.customerId)?.name : undefined}
      footer={<Actions><Btn perm={['crm', 'create']} variant="primary" disabled={busy} onClick={save} data-testid="deal-save">{was ? 'Save deal' : 'Add to pipeline'}</Btn>{was && <Btn variant="ghost" onClick={() => openDrawer({ kind: 'deal', id: was.id }, true)}>Cancel</Btn>}</Actions>}>
      <div className="form-grid">
        <Field label="Deal title" wide><input value={f.title} onChange={e => setF({ ...f, title: e.target.value })} placeholder={tAttr('e.g. Office tower lighting upgrade')} data-testid="deal-title" /></Field>
        <Field label="Customer or lead"><MasterSelect kind="customer" allowNew value={f.customerId} disabled={!!was} onChange={setCustomer} testid="deal-customer"><option value="">{tx('Choose…')}</option>{idx.data.customers.map(c => <option key={c.id} value={c.id}>{c.name} ({c.stage})</option>)}</MasterSelect>{f.customerId && <PartyRating type="customers" id={f.customerId} />}</Field>
        <OwnerField value={f} onChange={o => setF(x => ({ ...x, owner: o.owner, ownerId: o.ownerId }))} testid="deal-owner" />
        <BranchField value={f.branchId} onChange={v => setF(x => ({ ...x, branchId: v }))} testid="deal-branch" />
        {!was && <Field label="Stage"><select value={f.stage} onChange={e => setF({ ...f, stage: e.target.value })} data-testid="deal-stage">{stages.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}</select></Field>}
        <Field label="Expected close"><input type="date" value={f.expectedClose} onChange={e => setF({ ...f, expectedClose: e.target.value })} data-testid="deal-close" /></Field>
        <Field label="Ship from"><MasterSelect kind="warehouse" value={f.wh} onChange={v => setF({ ...f, wh: v })} testid="deal-wh"><option value="">{tx('Choose…')}</option>{awayStore && <option value={f.wh}>{tx('Another branch\'s store')}</option>}{stores.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></Field>
        <Field label="Source"><select value={f.source} onChange={e => setF({ ...f, source: e.target.value })} data-testid="deal-source"><option value="">{tx('Not set')}</option>{!!f.source && !LEAD_SOURCES.some(x => x === f.source) && <option value={f.source}>{f.source}</option>}{LEAD_SOURCES.map(x => <option key={x}>{x}</option>)}</select></Field>
        {f.customerId ? <Field label="Contact"><MasterSelect kind="contact" partyId={f.customerId} value={f.contactId} onChange={v => setF(x => ({ ...x, contactId: v }))} testid="deal-contact"><option value="">{people.length ? 'Choose…' : 'No contact yet'}</option>{people.map(c => <option key={c.id} value={c.id}>{c.name}{c.role ? `, ${c.role}` : ''}</option>)}</MasterSelect></Field>
          : <Field label="Contact"><select disabled value="" data-testid="deal-contact"><option value="">{tx('Pick the customer first')}</option></select></Field>}
        <CurrencyPicker value={fxp} onChange={setFxp} date={today()} partyCurrency={idx.data.customers.find(c => c.id === f.customerId)?.currency} allowed={allowedCurrencies(idx.data.customers.find(c => c.id === f.customerId))} kept={was ? was.fx?.currency ?? currencyCode() : undefined} testid="deal" />
        <Field label="Competitor"><input value={f.competitor} maxLength={120} onChange={e => setF({ ...f, competitor: e.target.value })} placeholder={tAttr('Who else is quoting')} data-testid="deal-competitor" /></Field>
        <Field label="Next step" wide><input value={f.nextStep} onChange={e => setF({ ...f, nextStep: e.target.value })} placeholder={tAttr('e.g. Site visit on Monday')} data-testid="deal-next" /></Field>
        {server && colleagues.length > 0 && <div className="field field-wide" role="group" aria-label={tx('Also working on it')}><span className="field-label">{tx('Also working on it')}</span>
          <div className="chips" data-testid="deal-members">{colleagues.map(p => <label key={p.id} className="check"><input type="checkbox" checked={members.includes(p.id)} onChange={() => setMembers(m => (m.includes(p.id) ? m.filter(x => x !== p.id) : [...m, p.id]))} data-testid={`deal-member-${p.name}`} /> {p.name}</label>)}</div>
          <span className="field-hint">{tx('They see this deal and its activities, also from another team or branch.')}</span></div>}
      </div>
      <div className="seg" role="radiogroup" aria-label={tAttr('Value')}>
        <button role="radio" aria-checked={mode === 'items'} className={`seg-btn${mode === 'items' ? ' on' : ''}`} onClick={() => setMode('items')} data-testid="deal-mode-items">{tx('Item lines')}</button>
        <button role="radio" aria-checked={mode === 'amount'} className={`seg-btn${mode === 'amount' ? ' on' : ''}`} onClick={() => setMode('amount')} data-testid="deal-mode-amount">{tx('Estimated amount only')}</button>
      </div>
      {mode === 'amount' ? <div className="form-grid"><Field label={`Estimated amount (${fxp.currency}, before VAT)`}><input type="number" min={0} step={500} value={amount} onChange={e => setAmount(Number(e.target.value))} data-testid="deal-amount" /></Field></div>
        : <LineEditor wh={f.wh} side="sell" lines={lines} onChange={setLines} amountLabel="Quoted price" defaultAmount={(i, u) => priceFor(idx.data, f.customerId, i.sku, undefined, u)} priceOf={{ customerId: f.customerId }} fx={foreign ? { currency: fxp.currency, rate } : undefined} />}
      <div className="totals"><b>Deal value {fmtAED(value)}</b>{foreign && <FxTotal fx={fxp} aed={value} label={`Deal value in ${fxp.currency}`} testid="deal-fx-total" />}</div>
    </Drawer>
  )
}
