/* Customisation without code: extra fields on any record, and approval workflows with stages and roles.
   Ideas from ERPNext's Custom Field / Customize Form and Workflow (states, transitions, allowed roles); our own code.
   Values and workflow states are kept beside the records, keyed by document, so every record type can use them. */
import type { Data } from './types'
import { PostingError, createSO } from './engine'
import { audit } from './approvals'
import { round2, today, uid } from './util'

const fail = (m: string): never => { throw new PostingError(m) }

/* ---------------- custom fields ---------------- */
export type CFDoctype = 'customer' | 'supplier' | 'item' | 'employee' | 'so' | 'po' | 'invoice' | 'project'
export const CF_DOCTYPES: { id: CFDoctype; label: string }[] = [
  { id: 'customer', label: 'Customer' }, { id: 'supplier', label: 'Supplier' }, { id: 'item', label: 'Item' }, { id: 'employee', label: 'Employee' },
  { id: 'so', label: 'Sales Order' }, { id: 'po', label: 'Purchase Order' }, { id: 'invoice', label: 'Sales Invoice' }, { id: 'project', label: 'Project' },
]
export type CFType = 'text' | 'number' | 'date' | 'select' | 'check'
export interface CustomField { id: string; doctype: CFDoctype; label: string; type: CFType; options?: string[]; required?: boolean; showInList?: boolean; hint?: string }
const key = (doctype: string, id: string) => `${doctype}:${id}`

export function addCustomField(d: Data, p: Omit<CustomField, 'id'>, by: string): CustomField {
  if (!CF_DOCTYPES.some(x => x.id === p.doctype)) fail('Choose where the field goes.')
  const label = p.label.trim()
  if (!label) fail('Name the field.')
  if ((d.customFields ?? []).some(f => f.doctype === p.doctype && f.label.toLowerCase() === label.toLowerCase())) fail(`${label} already exists on that record.`)
  const options = p.type === 'select' ? (p.options ?? []).map(o => o.trim()).filter(Boolean) : undefined
  if (p.type === 'select' && !options?.length) fail('List the choices, separated by commas.')
  const f: CustomField = { ...p, label, options, id: uid('cf') }
  d.customFields = [...(d.customFields ?? []), f]
  audit(d, by, 'customize', label, 'Custom field added', `${CF_DOCTYPES.find(x => x.id === p.doctype)?.label} · ${p.type}`)
  return f
}
export function removeCustomField(d: Data, id: string, by: string) {
  const f = (d.customFields ?? []).find(x => x.id === id) ?? fail('Field not found.')
  d.customFields = (d.customFields ?? []).filter(x => x.id !== id)
  for (const v of Object.values(d.customValues ?? {})) delete v[id]
  audit(d, by, 'customize', f.label, 'Custom field removed')
}
export const fieldsFor = (d: Data, doctype: CFDoctype) => (d.customFields ?? []).filter(f => f.doctype === doctype)
export const valuesFor = (d: Data, doctype: CFDoctype, id: string) => (d.customValues ?? {})[key(doctype, id)] ?? {}
export function setCustomValues(d: Data, doctype: CFDoctype, id: string, values: Record<string, string | number | boolean>, by: string) {
  const fields = fieldsFor(d, doctype)
  const clean: Record<string, string | number | boolean> = {}
  for (const f of fields) {
    let v = values[f.id]
    if (v === undefined || v === '') { if (f.required) fail(`${f.label} is required.`); continue }
    if (f.type === 'number') { v = Number(v); if (Number.isNaN(v)) fail(`${f.label} must be a number.`) }
    if (f.type === 'select' && !f.options?.includes(String(v))) fail(`${f.label}: choose one of ${f.options?.join(', ')}.`)
    if (f.type === 'check') v = !!v
    clean[f.id] = v
  }
  d.customValues = { ...(d.customValues ?? {}), [key(doctype, id)]: clean }
  audit(d, by, id, doctype, 'Custom fields updated')
}
export const missingRequired = (d: Data, doctype: CFDoctype, id: string) => fieldsFor(d, doctype).filter(f => f.required && (valuesFor(d, doctype, id)[f.id] === undefined || valuesFor(d, doctype, id)[f.id] === ''))
/** Custom values flattened for a list row, and the list columns for fields marked "show in list". */
export const cfRow = (d: Data, doctype: CFDoctype, id: string) => Object.fromEntries(fieldsFor(d, doctype).map(f => [`cf_${f.id}`, showValue(f, valuesFor(d, doctype, id)[f.id])]))
export const cfCols = (d: Data, doctype: CFDoctype) => fieldsFor(d, doctype).filter(f => f.showInList).map(f => ({ key: `cf_${f.id}`, label: f.label }))
export const showValue = (f: CustomField, v: unknown) => v === undefined || v === '' ? '' : f.type === 'check' ? (v ? 'Yes' : 'No') : String(v)

/* ---------------- workflows ---------------- */
export type WFDoctype = 'so' | 'po' | 'claim'
export const WF_DOCTYPES: { id: WFDoctype; label: string; gate: string }[] = [
  { id: 'so', label: 'Sales Order', gate: 'delivery' }, { id: 'po', label: 'Purchase Order', gate: 'receiving goods' }, { id: 'claim', label: 'Expense Claim', gate: 'approval' },
]
export interface Workflow { id: string; name: string; doctype: WFDoctype; minAmount: number; activeFrom: string; active: boolean; steps: { name: string; role: string }[] }
export interface WFState { step: number; rejected?: boolean; history: { step: string; action: 'Approved' | 'Rejected'; by: string; at: string; note?: string }[] }

export function saveWorkflow(d: Data, p: Omit<Workflow, 'id'> & { id?: string }, by: string): Workflow {
  if (!p.name.trim()) fail('Name the workflow.')
  if (!WF_DOCTYPES.some(x => x.id === p.doctype)) fail('Choose the record it applies to.')
  const steps = p.steps.filter(s => s.name.trim())
  if (!steps.length) fail('Add at least one stage.')
  for (const s of steps) if (!d.roles.some(r => r.id === s.role)) fail(`Choose who approves "${s.name}".`)
  if (p.minAmount < 0) fail('The amount cannot be negative.')
  const list = d.workflows ??= []
  if (p.active && list.some(w => w.active && w.doctype === p.doctype && w.id !== p.id)) fail(`Another active workflow already covers ${WF_DOCTYPES.find(x => x.id === p.doctype)?.label}s. Switch it off first.`)
  const w: Workflow = { ...p, id: p.id ?? uid('wf'), name: p.name.trim(), steps: steps.map(s => ({ name: s.name.trim(), role: s.role })) }
  const i = list.findIndex(x => x.id === w.id)
  if (i >= 0) list[i] = w; else list.push(w)
  audit(d, by, 'workflow', w.name, i >= 0 ? 'Workflow changed' : 'Workflow created', `${steps.map(s => s.name).join(' → ')}${w.minAmount ? ` · from AED ${w.minAmount}` : ''}`)
  return w
}

function docInfo(d: Data, doctype: WFDoctype, id: string): { no: string; date: string; amount: number } | undefined {
  if (doctype === 'so') { const s = d.salesOrders.find(x => x.id === id); return s && { no: s.no, date: s.date, amount: round2(s.lines.reduce((t, l) => t + l.qty * l.price, 0)) } }
  if (doctype === 'po') { const p = d.pos.find(x => x.id === id); return p && { no: p.no, date: p.date, amount: round2(p.lines.reduce((t, l) => t + l.qty * l.cost, 0)) } }
  const c = (d.claims ?? []).find(x => x.id === id); return c && { no: c.no, date: c.date, amount: round2(c.lines.reduce((t, l) => t + l.amount + l.vat, 0)) }
}
/** The workflow a document must pass, where it stands, and who acts next. */
export function wfStatus(d: Data, doctype: WFDoctype, id: string) {
  const doc = docInfo(d, doctype, id)
  const wf = (d.workflows ?? []).find(w => w.active && w.doctype === doctype)
  if (!doc || !wf || doc.date < wf.activeFrom || doc.amount < wf.minAmount) return null
  const st: WFState = (d.wfStates ?? {})[key(doctype, id)] ?? { step: 0, history: [] }
  const done = !st.rejected && st.step >= wf.steps.length
  const next = done || st.rejected ? undefined : wf.steps[st.step]
  return { wf, st, doc, done, next, rejected: !!st.rejected }
}
export function wfAct(d: Data, doctype: WFDoctype, id: string, approve: boolean, userId: string, note = '') {
  const s = wfStatus(d, doctype, id) ?? fail('No workflow applies to this document.')
  if (s.done) fail('Every stage is already approved.')
  if (s.rejected) fail('This document was rejected.')
  const user = d.users.find(u => u.id === userId) ?? fail('Unknown user.')
  const step = s.next!
  if (user.roleId !== step.role) fail(`"${step.name}" is for the ${d.roles.find(r => r.id === step.role)?.name ?? step.role} role.`)
  if (!approve && !note.trim()) fail('Say why it is rejected.')
  const st: WFState = { ...s.st, history: [...s.st.history, { step: step.name, action: approve ? 'Approved' : 'Rejected', by: userId, at: today(), ...(note.trim() ? { note: note.trim() } : {}) }] }
  if (approve) st.step += 1; else st.rejected = true
  d.wfStates = { ...(d.wfStates ?? {}), [key(doctype, id)]: st }
  audit(d, userId, id, s.doc.no, approve ? `${step.name}: approved` : `${step.name}: rejected`, note || undefined)
}
/** Called before the gated action: refuses while stages are open or after a rejection. */
export function wfGuard(d: Data, doctype: WFDoctype, id: string) {
  const s = wfStatus(d, doctype, id)
  if (!s || s.done) return
  const gate = WF_DOCTYPES.find(x => x.id === doctype)!.gate
  if (s.rejected) fail(`${s.doc.no} was rejected in the "${s.wf.name}" workflow, so ${gate} is blocked.`)
  fail(`${s.doc.no} is waiting for "${s.next!.name}" (${d.roles.find(r => r.id === s.next!.role)?.name}) before ${gate}.`)
}

/* ---------------- demo data ---------------- */
export function seedCustomize(d: Data, T: string) {
  d.customFields = []; d.customValues = {}; d.workflows = []; d.wfStates = {}
  const am = addCustomField(d, { doctype: 'customer', label: 'Account manager', type: 'select', options: ['Aisha', 'Rohan', 'Fatima'], showInList: true }, 'u1')
  addCustomField(d, { doctype: 'customer', label: 'Trade licence expiry', type: 'date', hint: 'From the copy on file' }, 'u1')
  const co = addCustomField(d, { doctype: 'item', label: 'Country of origin', type: 'select', options: ['China', 'UAE', 'Turkey', 'Germany', 'India'], showInList: true }, 'u1')
  addCustomField(d, { doctype: 'item', label: 'ESMA certified', type: 'check' }, 'u1')
  addCustomField(d, { doctype: 'so', label: 'Customer PO number', type: 'text' }, 'u1')
  addCustomField(d, { doctype: 'so', label: 'Site contact', type: 'text', hint: 'Name and mobile for the driver' }, 'u1')
  const owners = ['Aisha', 'Rohan', 'Fatima']
  d.customers.forEach((c, i) => { d.customValues![key('customer', c.id)] = { [am.id]: owners[i % 3] } })
  const origin: Record<string, string> = { Lighting: 'China', 'Cables & Wiring': 'UAE', Switchgear: 'Turkey', Accessories: 'China' }
  for (const it of d.items) d.customValues![key('item', it.sku)] = { [co.id]: origin[it.category] ?? 'UAE' }
  saveWorkflow(d, { name: 'Large sales orders', doctype: 'so', minAmount: 25000, activeFrom: T, active: true, steps: [{ name: 'Credit check', role: 'finance' }, { name: 'Owner approval', role: 'owner' }] }, 'u1')
  // a big order from today waits for Finance, so the workflow can be shown straight away
  const big = createSO(d, { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'CBL-25', qty: 100, price: 262 }], date: T, by: 'u4' })
  d.customValues![key('so', big.id)] = { [fieldsFor(d, 'so')[0].id]: 'CFM/PO/7731', [fieldsFor(d, 'so')[1].id]: 'Imran · 050 412 7731' }
  saveWorkflow(d, { name: 'Purchase orders over AED 50,000', doctype: 'po', minAmount: 50000, activeFrom: T, active: false, steps: [{ name: 'Finance review', role: 'finance' }] }, 'u1')
}
