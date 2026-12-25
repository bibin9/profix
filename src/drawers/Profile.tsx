/* The one page of a customer or a supplier: who they are with their phone, email, address and salesman right under the name,
 * what is owed, everything on file about them, every transaction, and the next actions. It replaces the side panel and the
 * separate profile page, which each held only part of this (client, 25 Dec: "keep only one and add complete details").
 * An item's page is ItemDrawer (Docs.tsx). */
import type { ReactNode } from 'react'
import { FileText, IdCard, Mail, MapPin, Pencil, Phone, Plus, ShoppingCart, User, UserCheck, Wallet } from 'lucide-react'
import { useApp } from '../lib/store'
import { Drawer, Iso, KV, Ltr, Section, StatusBadge } from '../components/ui'
import { FormJump, type JumpSeg } from '../components/FormSegments'
import { listName } from '../components/ListSelect'
import { MasterApproval } from '../components/MasterApproval'
import { Attachments } from '../components/Attachments'
import { ActiveToggle } from '../components/ActiveState'
import { CustomFieldsSection } from '../components/Customize'
import { CustomerPrices } from '../pages/CustomerPrices'
import { Btn, Actions } from './common'
import { PartyStart } from './PartyStart'
import { Party360 } from './Party360'
import { StatementButton } from './PartyStatement'
import { MergeButton, MergedNote, PartyAddresses } from './CustomerMore'
import { LicenceWarning, PartyFinance } from './PartyFinance'
import { CounterpartSection, CustomerCrm, CustomerRatingSection, SupplierRatingSection } from './PartySections'
import { FactGroups, PageOutput, Transactions, filled, useTransactions, type FactGroup, type TxRow } from './ProfileParts'
import { retainers, retApplied, retLeft, retRefunded } from '../lib/books'
import { advances, advLeft, advRecovered, termsList } from '../lib/terms'
import { depositStatus } from '../lib/deposits'
import { t as tx, tf } from '../lib/i18n'
import { customerDiscount, customerExposure, customerGroupOf, customerPriceList, invoiceBalance, docValue, VAT_RATE } from '../lib/engine'
import { billBalance, billStatus } from '../lib/accounting'
import { invoiceStatus } from '../lib/selling'
import { allowedCurrencies } from '../lib/currency'
import { countryName, salesmenOf } from '../lib/trade'
import { fmtAED, fmtDate, today, cx, currencyCode, round2 } from '../lib/util'
import { customerStage } from '../lib/partyStage'
import { phoneShown } from '../lib/phone'
import { partyShownName, vatStatusLabel, vatStatusOf } from '../lib/partyRules'
import { poStatusOf } from '../lib/docFacts'
import type { Data, Party } from '../lib/types'

export type ProfileOf = { type: 'customers' | 'suppliers'; id: string } | { type: 'items'; id: string }
type Side = 'customers' | 'suppliers'

/** The main address on one line, as it is written on an envelope. */
function addressLine(d: Data, p: Party): string {
  return [p.address, p.address2, p.area, cityOf(d, p), p.state !== cityOf(d, p) && p.state, p.poBox && `${tx('PO Box')} ${p.poBox}`, p.postalCode, p.country && tx(countryName(p.country))].filter(Boolean).join(', ')
}
const cityOf = (d: Data, p: Party) => listName(d, 'city', p.city)
/** The salesman on the customer, or the one whose employee record looks after them. */
function salesmanOf(d: Data, p: Party): string {
  const all = salesmenOf(d)
  return all.find(m => m.id === (p.salesmanId ?? all.find(x => x.empId && x.empId === p.salesRep)?.id))?.name ?? ''
}

/** Right under the name: phone, email, contact person, salesman, TRN and the whole address. */
function ContactStrip({ d, p, side }: { d: Data; p: Party; side: Side }) {
  const none = <span className="muted">{tx('Not set')}</span>
  const phone = phoneShown(p.phone, p.phoneCode)
  const addr = addressLine(d, p)
  const cells: [string, ReactNode, ReactNode, string, boolean?][] = [
    ['Phone', <Phone key="i" size={15} aria-hidden />, phone ? <a className="link" href={`tel:${phone.replace(/[^+\d]/g, '')}`}><Ltr>{phone}</Ltr></a> : none, 'contact-phone'],
    ['Email', <Mail key="i" size={15} aria-hidden />, p.email ? <a className="link" href={`mailto:${encodeURIComponent(p.email).replace(/%40/g, '@')}`}><Ltr>{p.email}</Ltr></a> : none, 'contact-email'],
    ['Contact person', <User key="i" size={15} aria-hidden />, p.contact ? <Iso>{[p.contactTitle, p.contact].filter(Boolean).join(' ')}</Iso> : none, 'contact-person'],
    // a role that is not sent the salesmen (the storekeeper) is not told "Not set" when there is one
    ...(side === 'customers' && (salesmanOf(d, p) || !p.salesmanId) ? [['Salesman', <UserCheck key="i" size={15} aria-hidden />, salesmanOf(d, p) || none, 'contact-salesman'] as [string, ReactNode, ReactNode, string]] : []),
    ['TRN', <IdCard key="i" size={15} aria-hidden />, p.trn ? <Ltr>{p.trn}</Ltr> : none, 'contact-trn'],
    ['Address', <MapPin key="i" size={15} aria-hidden />, addr ? <Iso>{addr}</Iso> : none, 'contact-address', true],
  ]
  return <dl className="contact-strip" data-testid="contact-strip">{cells.map(([label, icon, value, id, wide]) =>
    <div key={label} className={cx(wide && 'contact-wide')}><dt>{icon}{tx(label)}</dt><dd data-testid={id}>{value}</dd></div>)}</dl>
}

/** Everything else on file, in groups. Phone, email, address, TRN and salesman are under the name, so they are not repeated on
 *  screen; a printed page has no such strip and gets them as its first group. */
function partyFacts(d: Data, p: Party, side: Side, mayEdit: boolean, server: boolean): FactGroup[] {
  const cust = side === 'customers'
  const priced = cust ? customerPriceList(d, p.id) : undefined
  const disc = cust ? customerDiscount(d, p.id) : 0
  const allowed = cust ? allowedCurrencies(p) : null
  const list = (l: string, code?: string) => listName(d, l, code)
  return [
    ['Company', filled([
      ['Code', p.code], ['Registered as', p.partyType === 'individual' ? 'Individual' : p.partyType === 'company' ? 'Company' : ''],
      ['Legal name', p.legalName && p.legalName !== p.name ? p.legalName : ''],
      ...(cust ? [['Business type', p.category], ['Customer type', p.customerType], ['Customer slab', p.slab]] as [string, string | undefined][] : []),
      ['Cost centre', list('cost_centre', p.costCentre)],
      ...(cust ? [['Salesperson', p.salesRep ? d.employees.find(e => e.id === p.salesRep)?.name : '']] as [string, string | undefined][] : []),
      ['Group company', p.internal && 'Yes'], ['Merged on', p.mergedOn && fmtDate(p.mergedOn)],
      ...(d.lists?.defs ?? []).filter(l => l.custom && l.active && l.appliesTo.includes(cust ? 'customer' : 'supplier')).map((l): [string, string] => [l.label, list(l.list, p.fields?.[l.list])]),
    ])],
    ['Tax and licence', filled([
      ['VAT status', vatStatusLabel(vatStatusOf(p))], ['CT registration number', p.ctNo],
      // BRD v1.3 BR-81: the trade licence with its expiry, when on file
      ['Trade licence', [p.tradeLicenceNo, p.tradeLicenceExpiry && tf('expires {date}', { date: fmtDate(p.tradeLicenceExpiry) })].filter(Boolean).join(' · ')],
      ['Free Zone Number', p.freeZoneNo], ['Foreign tax number', p.foreignTaxNo],
      // a personal document number is for those who keep the record
      ['Emirates ID or passport', mayEdit && p.idNo],
      ['TIN', p.tin], ['Peppol ID', p.peppolId], ['On the Peppol network', p.peppol === 'yes' ? 'Yes' : p.peppol === 'no' ? 'No' : ''],
      ['Digital Location Number', [p.dlnIssuer, p.dln].filter(Boolean).join(' · ')], ['Digital Identity Number', [p.dinIssuer, p.din].filter(Boolean).join(' · ')],
      ['Agency Name', p.agencyName], ['Agency ID', p.agencyId], ['Legal Agency Identifier', p.legalAgencyId],
    ])],
    ['Terms and pricing', filled([
      ['Credit terms', tf('{n} days', { n: p.creditDays })], ['Payment terms', termsList(d).find(x => x.id === p.paymentTermsId)?.name],
      ...(cust ? [['Credit limit', p.creditLimit ? `${fmtAED(p.creditLimit)} · ${tf('{amount} available', { amount: fmtAED(Math.max(0, p.creditLimit - customerExposure(d, p.id))) })}` : 'No limit']] as [string, string][] : []),
      ['Billing currency', p.currency || currencyCode()], ['Allowed currencies', allowed?.join(', ')],
      ...(cust ? [['Price list', `${priced?.list.name ?? tx('Standard selling')}${priced?.group ? ` (${tx('from the group')})` : ''}`], ['Customer group', server || customerGroupOf(d, p.id) ? customerGroupOf(d, p.id)?.name ?? 'None' : ''],
        ['Default discount', disc ? `${disc}%${p.defaultDiscount ? '' : ` (${tx('from the group')})`}` : 'None']] as [string, string][] : []),
    ])],
  ]
}

export function PartyPage({ type, id }: { type: Side; id: string }) {
  const { server, idx, openDrawer, can, screenOpen } = useApp()
  const d = idx.data
  const cust = type === 'customers'
  // an inactive one still opens: its documents, balance and history stay
  const p = (cust ? idx.customers : idx.suppliers).get(id)
  const yearStart = `${today().slice(0, 4)}-01-01`
  let tiles: [string, string, string?][] = [], rows: TxRow[] = [], actions: ReactNode = null
  // round 8: a customer's badge is its stage, by the same rule as the Customers list and the document pickers
  let stage = 'Supplier'
  if (p && cust) {
    const invs = d.invoices.filter(i => i.customerId === p.id)
    stage = customerStage(p, invs.length > 0 || d.salesOrders.some(so => so.customerId === p.id))
    const due = invs.reduce((s, i) => s + invoiceBalance(i), 0)
    const overdue = invs.filter(i => i.dueDate < today()).reduce((s, i) => s + invoiceBalance(i), 0)
    const ytd = invs.filter(i => i.date >= yearStart).reduce((s, i) => s + i.total, 0)
    tiles = [['Balance due', fmtAED(due)], ['Overdue', fmtAED(overdue), overdue > 0 ? 'neg' : ''], ['Sales this year', fmtAED(ytd)], ['Credit limit', p.creditLimit ? fmtAED(p.creditLimit) : 'No limit']]
    rows = [
      ...invs.map((i): TxRow => ({ date: i.date, kind: 'Invoice', no: i.no, due: i.dueDate, amount: i.total, balance: invoiceBalance(i), status: invoiceStatus(i), open: { kind: 'invoice', id: i.id } })),
      ...d.payments.filter(x => x.kind === 'receipt' && x.partyId === p.id).map((x): TxRow => ({ date: x.date, kind: 'Receipt', no: x.no, amount: x.amount, open: { kind: 'payment', id: x.id } })),
      // client list 23 Dec (DA-01, DA-05): every deposit held for the customer, with what is still unallocated
      ...retainers(d).filter(x => x.customerId === p.id).map((x): TxRow => ({ date: x.date, kind: 'Deposit', no: x.no, amount: x.amount, balance: -retLeft(x), status: depositStatus(x.amount, retApplied(x), retRefunded(x)), open: { kind: 'deposit', side: 'customer', id: x.id } })),
      ...d.salesOrders.filter(o => o.customerId === p.id).map((o): TxRow => ({ date: o.date, kind: 'Sales order', no: o.no, amount: round2(o.lines.reduce((s, l) => s + l.qty * l.price, 0) * (1 + VAT_RATE)), status: o.status, open: { kind: 'so', id: o.id } })),
      ...d.quotations.filter(q => q.customerId === p.id).map((q): TxRow => ({ date: q.date, kind: 'Quotation', no: q.no, amount: round2(docValue(q.lines) * (1 + VAT_RATE)), status: q.status, open: { kind: 'quote', id: q.id } })),
    ]
    actions = <>
      {!p.inactive && <Btn perm={['sales', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'invoice-new', customerId: p.id })} data-testid="profile-new-invoice">New invoice</Btn>}
      {!p.inactive && <Btn perm={['sales', 'create']} icon={<FileText size={16} />} onClick={() => openDrawer({ kind: 'quote-new', customerId: p.id })}>New quotation</Btn>}
      {!p.inactive && <Btn perm={['crm', 'create']} onClick={() => openDrawer({ kind: 'deal-new', preset: { customerId: p.id } })} data-testid="party-new-deal">New deal</Btn>}
      {due > 0 && screenOpen('finance', 'receipts') && <Btn perm={['finance', 'post']} icon={<Wallet size={16} />} onClick={() => openDrawer({ kind: 'receipt-new', customerId: p.id })} data-testid="profile-receive">Receive payment</Btn>}
    </>
  } else if (p) {
    const bills = d.bills.filter(b => b.supplierId === p.id)
    const due = bills.reduce((s, b) => s + billBalance(b), 0)
    const ytd = bills.filter(b => b.date >= yearStart).reduce((s, b) => s + b.total, 0)
    const openPos = d.pos.filter(o => o.supplierId === p.id && !['Closed', 'Cancelled', 'Received', 'Billed'].includes(o.status)).length
    tiles = [['Payable', fmtAED(due)], ['Overdue', fmtAED(bills.filter(b => b.dueDate < today()).reduce((s, b) => s + billBalance(b), 0))], ['Purchases this year', fmtAED(ytd)], ['Open purchase orders', String(openPos)]]
    rows = [
      ...bills.map((b): TxRow => ({ date: b.date, kind: 'Bill', no: b.no, due: b.dueDate, amount: b.total, balance: billBalance(b), status: billStatus(b, today()), open: { kind: 'bill', id: b.id } })),
      ...d.payments.filter(x => x.kind === 'supplier' && x.partyId === p.id).map((x): TxRow => ({ date: x.date, kind: 'Payment', no: x.no, amount: x.amount, open: { kind: 'payment', id: x.id } })),
      ...advances(d).filter(x => x.supplierId === p.id).map((x): TxRow => ({ date: x.date, kind: 'Advance', no: x.no, amount: x.amount, balance: -advLeft(x), status: depositStatus(x.amount, advRecovered(x)), open: { kind: 'deposit', side: 'supplier', id: x.id } })),
      ...d.pos.filter(o => o.supplierId === p.id).map((o): TxRow => ({ date: o.date, kind: 'Purchase order', no: o.no, amount: round2(o.lines.reduce((s, l) => s + l.qty * l.cost, 0) * (1 + VAT_RATE)), status: poStatusOf(d, o), open: { kind: 'po', id: o.id } })),
    ]
    actions = <>
      {!p.inactive && <Btn perm={['procurement', 'create']} variant="primary" icon={<ShoppingCart size={16} />} onClick={() => openDrawer({ kind: 'po-new', preset: { supplierId: p.id } })}>New purchase order</Btn>}
      {!p.inactive && <Btn perm={['finance', 'create']} icon={<FileText size={16} />} onClick={() => openDrawer({ kind: 'bill-new', supplierId: p.id })}>New bill</Btn>}
      {due > 0 && <Btn perm={['finance', 'post']} icon={<Wallet size={16} />} onClick={() => openDrawer({ kind: 'supplier-pay', supplierId: p.id })} data-testid="profile-pay">Pay supplier</Btn>}
    </>
  }
  const list = useTransactions(rows)
  if (!p) return <Drawer title="Not found"><p>This record no longer exists.</p></Drawer>
  // BRD v1.3 BR-73: a company is shown and printed as M/s <name>
  const title = partyShownName(p), side = cust ? 'customer' : 'supplier'
  const sub = [p.code, cityOf(d, p)].filter(Boolean).join(' · ')
  // the server lets CRM, and the side's own module, change the record: the same people are offered Edit
  const own: ['crm' | 'sales' | 'procurement', 'create'] = [can('crm', 'create') ? 'crm' : cust ? 'sales' : 'procurement', 'create']
  const mayEdit = can(own[0], 'create')
  const facts = partyFacts(d, p, type, mayEdit, server)
  const reach: FactGroup = ['Contact and address', filled([['Phone', phoneShown(p.phone, p.phoneCode)], ['Email', p.email], ['Contact person', p.contact], ['Address', addressLine(d, p)], ['TRN', p.trn], ...(cust ? [['Salesman', salesmanOf(d, p)] as [string, string]] : [])])]
  // bank details, when any are on file (UAT 8 Dec). BRD BR-05/09: a supplier's only; a customer's are kept on file but not shown
  const bank: [string, string][] = !cust && (p.bankName || p.bankAccountNo || p.iban) ? [['Bank', p.bankName || '—'], ['Account name', p.bankAccountName || '—'], ['Account number', p.bankAccountNo || '—'], ['IBAN', p.iban || '—'], ['SWIFT / BIC', p.swift || '—']] : []
  const prices = cust && server && (can('sales', 'view') || can('finance', 'view'))
  const jump: JumpSeg[] = [['details', 'Details'], ['money', 'Finance'], ['tx', 'Transactions'], ...(cust ? [['crm', 'Deals and contacts'] as JumpSeg] : []), ...(prices ? [['prices', 'Prices'] as JumpSeg] : []), ['files', 'Documents']]
  return (
    <Drawer full del={{ type: side, id: p.id }} title={<><span className="party-title-name" title={title}>{title}</span> <StatusBadge status={stage} /></>} subtitle={sub}
      head={<ContactStrip d={d} p={p} side={type} />}
      footer={<Actions>{actions}
        <Btn icon={<Pencil size={16} />} perm={own} onClick={() => openDrawer({ kind: 'party-edit', type, id: p.id })} data-testid="profile-edit">Edit details</Btn>
        {cust && <MergeButton p={p} />}
        <StatementButton side={side} id={p.id} />
        <PageOutput title={title} sub={sub} tiles={tiles} groups={[reach, ...facts, ...(bank.length ? [['Bank details', bank] as FactGroup] : [])]} rows={list.shown} />
        <ActiveToggle kind={type} id={p.id} name={p.name} inactive={p.inactive} merged={!!p.mergedInto} /></Actions>}>
      <div className="profile" data-testid="profile">
        <FormJump segs={jump} testidPrefix="profile-jump" navTestid="profile-jump" />
        {server && <MasterApproval kind={side} id={p.id} />}
        <PartyStart type={type} id={p.id} name={p.name} inactive={p.inactive} />
        {cust && <MergedNote p={p} />}
        <LicenceWarning expiry={p.tradeLicenceExpiry} />
        {/* everything on file comes first, as on the item page: the client asked for the complete details to be easy to see (25 Dec) */}
        <div data-seg="details"><Section title="Details"><FactGroups groups={facts} testid="party-details" /></Section></div>
        <div data-seg="money">
          {/* BRD v1.3 BR-82: the Finance block; each figure narrows Transactions to what is behind it */}
          <h3 className="form-sub" data-testid="profile-finance-head">{tx('Finance')}</h3>
          <PartyFinance side={type} id={p.id} onFilter={list.showOnly} />
          <div className="profile-tiles">{tiles.map(([k, v, tone]) => <div key={k} className="profile-tile"><span>{tx(k)}</span><b className={cx(tone)}>{tx(v)}</b></div>)}</div>
          <Party360 side={type} id={p.id} rows={list.rows} onFilter={list.showOnly} />
        </div>
        <div className="profile-grid">
          {/* the small cards share the narrow column, so Transactions always gets the wide one (retest S1, 12 Dec) */}
          <div className="profile-side">
            {bank.length > 0 && <Section title="Bank details"><div data-testid="party-bank-view"><KV items={bank} /></div></Section>}
            <PartyAddresses side={type} id={p.id} />
            {cust ? <CustomerRatingSection id={p.id} /> : <SupplierRatingSection id={p.id} />}
            {/* BRD BR-05: a customer no longer offers "Also a supplier" (nor a lead stage); one already linked still shows its combined balance */}
            {(!cust || p.counterpartId) && <CounterpartSection type={type} id={p.id} />}
          </div>
          <div className="profile-main">
            <div data-seg="tx"><Transactions of={list} /></div>
            {cust && <div className="profile-main" data-seg="crm"><CustomerCrm id={p.id} /></div>}
            {/* BR-103: the customer's own fixed prices, with + New in a popup */}
            {prices && <div data-seg="prices"><Section title="Prices"><CustomerPrices customerId={p.id} /></Section></div>}
            <div className="profile-main" data-seg="files">
              <Attachments docType={side} docId={p.id} canAdd={mayEdit} />
              <CustomFieldsSection doctype={side} id={p.id} perm={['crm', 'create']} />
            </div>
          </div>
        </div>
      </div>
    </Drawer>
  )
}
