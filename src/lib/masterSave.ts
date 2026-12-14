import { t, tf } from './i18n'
import { masterById } from './masters'
import type { ModuleId } from './types'

/**
 * Round 7 (owner, 14 Dec): "once we created any records in master screen it should close and move to list screen saying
 * record created successfully; currently it's staying on same screen". What a master's form does once Save worked:
 * - pick: it was opened from "+ New …" in a document or a picker, so the record is put on the document (as before)
 * - back: an existing record was edited, so the form closes onto what it was opened from (the list or the record's panel)
 * - again: "Save and add another", so the form stays open, blank, for the next one (what Save did before round 7)
 * - list: a new record from the list's own "New …" button, so the form closes onto the list, the record on top
 */
export type AfterSave = 'pick' | 'back' | 'again' | 'list'
export function afterMasterSave(o: { pick?: string; editing?: boolean; again?: boolean }): AfterSave {
  if (o.pick) return 'pick'
  if (o.editing) return 'back'
  return o.again ? 'again' : 'list'
}
/** "Save and add another" sits beside Save only on a new record's own form: never on a document's "+ New …" popup, never when editing. */
export const offersAddAnother = (o: { pick?: string; editing?: boolean }) => !o.pick && !o.editing

/** A form opened from All Masters or a Masters group (not from the list itself) goes on to the master's list once a
 *  new record is saved, so the user sees it there. From anywhere else (the list, a panel, a screen) it only closes. */
export function listAfterCreate(master: string, route: { module: ModuleId; page?: string }): { module: ModuleId; page: string } | null {
  if (route.module !== 'masters') return null
  const m = masterById(master)
  return m ? { module: m.module, page: m.page } : null
}

/* ---- the record just created: the list it lands in puts it on top and flashes it ---- */
/** How long a new record counts as just created, in ms: long enough for the server to answer and the list to draw it. */
export const FRESH_MS = 8000
let created: { id: string; at: number } | null = null
const subs = new Set<() => void>()
/** Say which record was just created (its row id in the list: a customer's id, an item's SKU, an account's code…). */
let expiry: ReturnType<typeof setTimeout> | undefined
export function markCreated(id: string, now = Date.now()) {
  created = { id, at: now }; subs.forEach(f => f())
  // once it is no longer fresh it is forgotten, so a list opened later shows in its own order again
  clearTimeout(expiry)
  const t = setTimeout(() => { if (created?.id === id) { created = null; subs.forEach(f => f()) } }, FRESH_MS)
  ;(t as { unref?: () => void }).unref?.()
  expiry = t
}
export function subscribeCreated(f: () => void) { subs.add(f); return () => { subs.delete(f) } }
export const createdSnapshot = () => created
/** The record created within the last few seconds, if any. */
export function freshCreated(now = Date.now(), c = created): string | null { return c && now - c.at < FRESH_MS ? c.id : null }
/** The rows with the new record first, so it is on the first page whatever the sort; the others keep their order. */
export function pinFirst<T extends { _id: string }>(rows: T[], id: string | null): T[] {
  if (!id) return rows
  const i = rows.findIndex(r => r._id === id)
  return i <= 0 ? rows : [rows[i], ...rows.slice(0, i), ...rows.slice(i + 1)]
}

/* ---- the messages, in English and Arabic (templates in i18n-more.ts) ---- */
/** "Enter the next …" said after "Save and add another", as Save said it before round 7. */
const NEXT: Record<string, string> = {
  item: 'Enter the next item.', customer: 'Enter the next customer.', supplier: 'Enter the next supplier.', account: 'Enter the next account.',
  salesman: 'Enter the next salesman.', group: 'Enter the next group.', warehouse: 'Enter the next warehouse.', branch: 'Enter the next branch.', unit: 'Enter the next unit.',
}
export const nextLine = (kind: keyof typeof NEXT | string) => (NEXT[kind] ? ` ${t(NEXT[kind])}` : '')
/** A saved record's message with "Enter the next …" after it when the form stays open for another one. */
export const withNext = (text: string, kind: string, again: boolean) => text + (again ? nextLine(kind) : '')

/** Round 8: a value added to a company list (cost centre, brand, customer type…) is announced like every other master:
 *  "Cost centre Projects created.", from the list's name ("Cost centres") made singular. */
export function listSingular(label: string): string {
  const s = label.trim().replace(/ies$/i, 'y').replace(/(ch|sh|x)es$/i, '$1').replace(/s$/i, '')
  return s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : s
}
export const listCreated = (label: string, name: string) => tf('{kind} {name} created.', { kind: t(listSingular(label)), name })
/** Round 8 item 10: the "+ New item…" line of a document's pick list, in the screen's language ("+ إضافة صنف…"). */
export const newOptionText = (kind: string) => t('+ New {kind}…').replace('{kind}', t(kind)) // a word, not a value: no isolates
