/* Raise a document for this party from their own screen (10 Dec): every purchase document from a supplier, every sales
   document from a customer, each opening with the party already filled in. Only the documents the user's role may
   raise are offered, and none for an inactive party. Documents with no source (goods receipt, delivery note, returns)
   are server-only, like their forms. */
import { ShoppingCart, PackageCheck, FileText, Wallet, Undo2, MessageSquare, ClipboardList, Truck, Receipt } from 'lucide-react'
import { useApp, type DrawerSpec } from '../lib/store'
import type { ModuleId, PermAction } from '../lib/types'
import { Btn } from './common'
import { tf } from '../lib/i18n'
import { PendingStarts } from './CombinePending'
import { anyBranch, deliversAlone, receivesAlone } from '../lib/docOrder'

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

/** "Start a document for …": one row of buttons, those the role may use. Nothing shows when it may use none. */
export function PartyStart({ type, id, name, inactive }: { type: 'customers' | 'suppliers'; id: string; name: string; inactive?: boolean }) {
  const { idx, server, can, openDrawer, branchesAllowed } = useApp()
  if (inactive) return null
  const starts = partyStarts(type, id, server).filter(s => can(s.perm[0], s.perm[1]))
    // Workflow Studio 2A: a delivery note or a goods receipt of its own only where it may come first
    .filter(s => (s.spec.kind !== 'dn-new' || anyBranch(idx.data, branchesAllowed, deliversAlone)) && (s.spec.kind !== 'grn-new' || anyBranch(idx.data, branchesAllowed, receivesAlone)))
  if (!starts.length) return null
  return <div className="party-start" data-testid="party-start">
    <div className="small muted" style={{ marginBottom: 6 }}>{tf(type === 'suppliers' ? 'Start a document for {name}: it opens with the supplier filled in.' : 'Start a document for {name}: it opens with the customer filled in.', { name })}</div>
    <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
      {starts.map(s => <Btn key={s.testid} icon={s.icon} onClick={() => openDrawer(s.spec)} data-testid={s.testid}>{s.label}</Btn>)}
    </div>
    {/* 14 Dec: what is pending for this party, combined on one document (shown only when two or more are pending) */}
    {server && <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 8 }} data-testid="party-pending"><PendingStarts type={type} id={id} /></div>}
  </div>
}
