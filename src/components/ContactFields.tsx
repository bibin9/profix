/* The fields of a new contact, on the Contacts page and in the popup a deal opens ("+ New contact"). */
import { tAttr } from '../lib/i18n'
import { useState } from 'react'
import { useApp } from '../lib/store'
import { useRun } from '../lib/useRun'
import { addContact, editContact, type Contact } from '../lib/crm'
import { tf } from '../lib/i18n'
import { contactEditOnServer, contactOnServer } from '../lib/server'
import { Drawer, Field, Btn, Modal } from './ui'
import { MasterSelect } from './MasterSelect'
import { Actions } from '../drawers/common'

export type ContactDraft = Omit<Contact, 'id'>
/** fixed: the company is the one on the deal, and is not changed here. */
export function ContactFields({ f, setF, fixed }: { f: ContactDraft; setF: (f: ContactDraft | ((x: ContactDraft) => ContactDraft)) => void; fixed?: boolean }) {
  const d = useApp().idx.data
  const parties = f.partyType === 'customer' ? d.customers.filter(c => !c.internal) : d.suppliers
  return (
    <div className="form-grid" data-testid="con-form">
      <Field label="Name"><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} data-testid="con-name" /></Field>
      <Field label="Works for"><select value={f.partyType} disabled={fixed} onChange={e => { const t = e.target.value as 'customer' | 'supplier'; setF({ ...f, partyType: t, partyId: (t === 'customer' ? d.customers.filter(c => !c.internal) : d.suppliers)[0]?.id ?? '' }) }}><option value="customer">A customer</option><option value="supplier">A supplier</option></select></Field>
      <Field label="Company"><MasterSelect kind={f.partyType} newOnServer allowNew noOpen disabled={fixed} value={f.partyId} onChange={v => setF(x => ({ ...x, partyId: v }))} testid="con-party">{parties.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</MasterSelect></Field>
      <Field label="Job title"><input value={f.role} onChange={e => setF({ ...f, role: e.target.value })} placeholder={tAttr('e.g. Procurement Manager')} /></Field>
      <Field label="Email"><input value={f.email} onChange={e => setF({ ...f, email: e.target.value })} data-testid="con-email" /></Field>
      <Field label="Mobile / WhatsApp"><input value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} data-testid="con-phone" /></Field>
      <Field label="Marketing" wide><label className="check"><input type="checkbox" checked={f.optIn} onChange={e => setF({ ...f, optIn: e.target.checked })} /> Agreed to receive offers and news</label></Field>
      <Field label="Main contact"><label className="check"><input type="checkbox" checked={!!f.primary} onChange={e => setF({ ...f, primary: e.target.checked })} /> The person to address documents to</label></Field>
    </div>
  )
}
export function ContactForm({ pick, typed, partyId }: { pick?: string; typed?: string; partyId: string }) {
  const { busy, closeDrawer, setPicked, user } = useApp(), run = useRun()
  const [f, setF] = useState<ContactDraft>({ name: typed?.trim() ?? '', partyType: 'customer', partyId, role: '', email: '', phone: '', optIn: false })
  const save = () => {
    let id = ''
    void run(dd => { id = addContact(dd, f, user.id).id }, async () => { id = (await contactOnServer(f)).id }, 'Contact added.').then(done => { if (done) { if (pick) setPicked(pick, id); closeDrawer() } })
  }
  return <Drawer quick={!!pick} title="New contact" subtitle="A person you deal with at this customer."
    footer={<Actions><Btn perm={['crm', 'create']} variant="primary" disabled={busy} onClick={save} data-testid="con-save">Save contact</Btn></Actions>}>
    <ContactFields f={f} setF={setF} fixed />
  </Drawer>
}
/** Correct a contact's name, job title, email or number, on the Contacts page and on the customer. */
export function ContactEdit({ c, onClose }: { c: Contact; onClose: () => void }) {
  const { busy, user } = useApp(), run = useRun(), [fix, setFix] = useState(c)
  return <Modal title={tf('Edit {name}', { name: c.name })} onClose={onClose} testid="con-edit-pop" actions={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" disabled={busy || !fix.name.trim() || (!fix.email.trim() && !fix.phone.trim())} onClick={() => void run(dd => editContact(dd, fix.id, fix, user.id), () => contactEditOnServer(fix.id, fix), 'Contact saved.').then(done => { if (done) onClose() })} data-testid="con-edit-save">Save</Btn></>}>
        <div className="form-grid">
          <Field label="Name"><input value={fix.name} onChange={e => setFix({ ...fix, name: e.target.value })} data-testid="con-edit-name" /></Field>
          <Field label="Job title"><input value={fix.role} onChange={e => setFix({ ...fix, role: e.target.value })} /></Field>
          <Field label="Email"><input value={fix.email} onChange={e => setFix({ ...fix, email: e.target.value })} data-testid="con-edit-email" /></Field>
          <Field label="Mobile / WhatsApp"><input value={fix.phone} onChange={e => setFix({ ...fix, phone: e.target.value })} data-testid="con-edit-phone" /></Field>
        </div></Modal>
}
