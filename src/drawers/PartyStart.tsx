/* Raise a document for this party from their own screen (10 Dec): every purchase document from a supplier, every sales
   document from a customer, each opening with the party already filled in. Only the documents the user's role may
   raise are offered, and none for an inactive party. Documents with no source (goods receipt, delivery note, returns)
   are server-only, like their forms. */
import { ShoppingCart, PackageCheck, FileText, Wallet, Undo2, MessageSquare, ClipboardList, Truck, Receipt, Handshake, CalendarPlus, UserPlus } from 'lucide-react'
import { useApp, type DrawerSpec } from '../lib/store'
import type { ModuleId, PermAction } from '../lib/types'
import { Btn } from './common'
import { tf } from '../lib/i18n'
import { PendingStarts } from './CombinePending'
import { anyBranch, deliversAlone, receivesAlone } from '../lib/docOrder'
import { frozen } from '../lib/freeze'

interface Start { label: string; spec: DrawerSpec; perm: [ModuleId, PermAction]; icon: React.ReactNode; testid: string; serverOnly?: boolean }

function partyStarts(type: 'customers' | 'suppliers', id: string, server: boolean): Start[] {
  const all: Start[] = type === 'suppliers' ? [
    { label: 'Purchase order', spec: { kind: 'po-new', preset: { supplierId: id } }, perm: ['procurement', 'create'], icon: <ShoppingCart size={15} />, testid: 'start-po' },
    { label: 'Goods receipt', spec: { kind: 'grn-new', supplierId: id }, perm: ['procurement', 'post'], icon: <PackageCheck size={15} />, testid: 'start-grn', serverOnly: true },
    { label: 'Bill', spec: { kind: 'bill-new', supplierId: id }, perm: ['finance', 'create'], icon: <FileText size={15} />, testid: 'start-bill' },
    { label: 'Payment', spec: { kind: 'supplier-pay', supplierId: id }, perm: ['finance', 'post'], icon: <Wallet size={15} />, testid: 'start-pay' },
    { label: 'Purchase return', spec: { kind: 'ret-direct', for: 'prn', partyId: id }, perm: ['procurement', 'post'], icon: <Undo2 size={15} />, testid: 'start-prn', serverOnly: true },
  ] : [
    { label: 'Enquiry', spec: { kind: 'enquiry-new', customerId: id }, perm: ['sales', 'create'], icon: <MessageSquare size={15} />, testid: 'start-enquiry' },
    { label: 'Quotation', spec: { kind: 'quote-new', customerId: id }, perm: ['sales', 'create'], icon: <FileText size={15} />, testid: 'start-quote' },
    { label: 'Sales order', spec: { kind: 'so-new', customerId: id }, perm: ['sales', 'create'], icon: <ClipboardList size={15} />, testid: 'start-so' },
    { label: 'Delivery note', spec: { kind: 'dn-new', customerId: id }, perm: ['sales', 'post'], icon: <Truck size={15} />, testid: 'start-dn', serverOnly: true },
    { label: 'Invoice', spec: { kind: 'invoice-new', customerId: id }, perm: ['sales', 'create'], icon: <Receipt size={15} />, testid: 'start-invoice' },
    { label: 'Receipt', spec: { kind: 'receipt-new', customerId: id }, perm: ['finance', 'post'], icon: <Wallet size={15} />, testid: 'start-receipt' },
    { label: 'Sales return', spec: { kind: 'ret-direct', for: 'srn', partyId: id }, perm: ['finance', 'create'], icon: <Undo2 size={15} />, testid: 'start-srn', serverOnly: true },
  ]
  return all.filter(s => server || !s.serverOnly)
}

/** The bottom bar's document buttons: each opens with the customer or supplier filled in, and only those the role may use show.
 *  Client, 25 Dec: "keep buttons down", so this is their one place on the page. While money is owed, Receipt reads Receive payment
 *  (Payment: Pay supplier), and that one also stays for a customer or supplier who is no longer active. */
export function PartyStart({ type, id, name, inactive, owed }: { type: 'customers' | 'suppliers'; id: string; name: string; inactive?: boolean; owed: boolean }) {
  const { idx, server, can, openDrawer, branchesAllowed, screenOpen } = useApp()
  const cust = type === 'customers'
  const stopped = cust && frozen(idx.data, id)
  const isMoney = (s: Start) => s.spec.kind === 'receipt-new' || s.spec.kind === 'supplier-pay'
  const starts = partyStarts(type, id, server).filter(s => can(s.perm[0], s.perm[1]))
    .filter(s => !inactive || (isMoney(s) && owed))
    // 26 Dec: no new order, delivery note or invoice while the customer is frozen for not paying
    .filter(s => !stopped || !['so-new', 'dn-new', 'invoice-new'].includes(s.spec.kind))
    .filter(s => s.spec.kind !== 'receipt-new' || screenOpen('finance', 'receipts'))
    // Workflow Studio 2A: a delivery note or a goods receipt of its own only where it may come first
    .filter(s => (s.spec.kind !== 'dn-new' || anyBranch(idx.data, branchesAllowed, deliversAlone)) && (s.spec.kind !== 'grn-new' || anyBranch(idx.data, branchesAllowed, receivesAlone)))
  const deal = cust && !inactive && can('crm', 'create')
  if (!starts.length && !deal) return null
  const mainKind = cust ? 'invoice-new' : 'po-new'
  const main = starts.find(s => s.spec.kind === mainKind) ?? starts[0]
  return <div className="foot-group" role="group" data-testid="party-start"
    aria-label={tf(cust ? 'Start a document for {name}: it opens with the customer filled in.' : 'Start a document for {name}: it opens with the supplier filled in.', { name })}>
    {starts.map(s => {
      const pay = isMoney(s) && owed
      return <Btn key={s.testid} variant={s === main ? 'primary' : undefined} icon={s.icon} onClick={() => openDrawer(s.spec)} data-testid={pay ? (cust ? 'profile-receive' : 'profile-pay') : s.testid}>
        {pay ? (cust ? 'Receive payment' : 'Pay supplier') : s.spec.kind === 'invoice-new' ? 'New invoice' : s.spec.kind === 'po-new' ? 'New purchase order' : s.label}</Btn>
    })}
    {deal && <>
      <Btn icon={<Handshake size={15} />} onClick={() => openDrawer({ kind: 'deal-new', preset: { customerId: id }, keep: true })} data-testid="party-new-deal">New deal</Btn>
      <Btn icon={<CalendarPlus size={15} />} onClick={() => openDrawer({ kind: 'activity-new', type: 'Call', related: { kind: 'customer', id }, keep: true })} data-testid="p360-add-act">Add follow-up</Btn>
      <Btn icon={<UserPlus size={15} />} onClick={() => openDrawer({ kind: 'contact-new', partyId: id, keep: true })} data-testid="p360-add-contact">Add contact</Btn></>}
    {/* 14 Dec: what is pending for this party, combined on one document (shown only when two or more are pending) */}
    {server && !inactive && starts.length > 0 && <PendingStarts type={type} id={id} />}
  </div>
}
