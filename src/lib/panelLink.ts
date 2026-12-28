/* Open a record panel in a new window (15 Dec request: "open new window option from the side sliding screen, so users
 * can open multiple windows at the same time"). A saved record's panel has its own address: the screen it was opened on
 * (#/module/page) plus ?panel=… naming the record. A new window on that address opens signed in (the session is a
 * cookie), on the same screen, with that panel on top. New and edit forms have no address: their typing can't move to
 * another window. Access is checked as always by the panel itself, so an address passed to someone who may not see the
 * record opens nothing of it. */

/** The record panels that may open in a new window, with the fields that name their record. Forms (…-new, …-edit,
 *  pickers and payment entry) are left out on purpose. A profile (kind 'profile') is handled on its own, below. */
export const RECORD_PANELS: Record<string, readonly string[]> = {
  account: ['code'], asset: ['id'], bill: ['id'], bom: ['id'], claim: ['id'], deal: ['id'], employee: ['id'], enquiry: ['id'],
  deposit: ['side', 'id'], grn: ['id'], invoice: ['id'], item: ['sku'], journal: ['id'], lcv: ['id'], lead: ['id'], mr: ['id'], opening: ['id'],
  party: ['type', 'id'], payment: ['id'], payroll: ['id'], payslip: ['runId', 'empId'], pdc: ['id'], po: ['id'], prn: ['id'], retreq: ['id'],
  project: ['id'], quote: ['id'], rfq: ['id'], service: ['id'], so: ['id'], srn: ['id'], ste: ['id'], transfer: ['id'], wo: ['id'],
}
const PARTY_TYPES = ['customers', 'suppliers']
/** Panels the server build does not show as side panels yet (HR keeps people and payroll on its own screens there), so a
 *  new window would only say "not found": no button for them on the server. */
export const NOT_ON_SERVER: readonly string[] = ['employee', 'payroll', 'payslip']
const PROFILE_TYPES = ['customers', 'suppliers', 'items']
export const PANEL_PARAM = 'panel'

type Spec = { kind: string } & Record<string, unknown>

/** Only the fields that name the record, or null when this panel is not a saved record (a form, a picker). */
export function recordOf(spec: Spec | null | undefined): Spec | null {
  if (!spec || typeof spec !== 'object' || typeof spec.kind !== 'string') return null
  // a customer's, supplier's or item's profile (opened from its name in lists): named by its type and id
  if (spec.kind === 'profile') {
    const of = spec.of as Record<string, unknown> | undefined
    if (!of || typeof of !== 'object' || !PROFILE_TYPES.includes(of.type as string) || typeof of.id !== 'string' || !of.id || of.id.length > 200) return null
    return { kind: 'profile', of: { type: of.type as string, id: of.id } }
  }
  const keys = Object.prototype.hasOwnProperty.call(RECORD_PANELS, spec.kind) ? RECORD_PANELS[spec.kind] : undefined
  if (!keys) return null
  const out: Record<string, string> = { kind: spec.kind }
  for (const k of keys) {
    const v = spec[k]
    if (typeof v !== 'string' || !v || v.length > 200) return null
    out[k] = v
  }
  if (spec.kind === 'party' && !PARTY_TYPES.includes(out.type!)) return null
  return out as Spec
}

/** The address of this panel's record, on the screen it is shown over. Other parameters (the company, ?org=) are kept. */
export function panelHref(spec: Spec, at: { href: string; hash: string }): string | null {
  const rec = recordOf(spec)
  if (!rec) return null
  const u = new URL(at.href)
  u.searchParams.set(PANEL_PARAM, JSON.stringify(rec))
  u.hash = at.hash || '#/'
  return u.toString()
}

/** The record panel an address asks for, if any and valid. */
export function panelFromSearch(search: string): Spec | null {
  const raw = new URLSearchParams(search).get(PANEL_PARAM)
  if (!raw || raw.length > 1000) return null
  try { return recordOf(JSON.parse(raw) as Spec) } catch { return null }
}

/** Read the panel an address asks for and take it out of the address bar, so a reload or Back does not open it again. */
export function takePanelFromAddress(): Spec | null {
  if (typeof location === 'undefined' || !location.search.includes(PANEL_PARAM)) return null
  const spec = panelFromSearch(location.search)
  try {
    const u = new URL(location.href); u.searchParams.delete(PANEL_PARAM)
    history.replaceState(history.state, '', u.toString())
  } catch { /* ignore */ }
  return spec
}

/** Window size for a new window: the same as this one, a little offset so both can be seen. */
export function newWindowFeatures(w: { outerWidth: number; outerHeight: number; screenX: number; screenY: number }): string {
  const width = Math.max(800, Math.round(w.outerWidth || 1280)), height = Math.max(600, Math.round(w.outerHeight || 860))
  return `noopener,width=${width},height=${height},left=${Math.round((w.screenX || 0) + 40)},top=${Math.round((w.screenY || 0) + 40)}`
}

/** Panels opened from an address (a new window or a shared link). When such a panel finds no record, the person is told it
 *  is not available to them, not that it was deleted: their role or branch may simply not reach it. */
const fromLink = new WeakSet<object>()
export const markFromLink = (spec: object) => { fromLink.add(spec) }
export const isFromLink = (spec: object | null | undefined) => !!spec && fromLink.has(spec)
/** A panel that found no record ("Invoice not found"): it gets no Open in new window. */
export const isMissingTitle = (title: unknown) => typeof title === 'string' && /(^|\s)not found$/i.test(title)
export const NOT_AVAILABLE = { title: 'Record not available', text: 'This record is not available to you. It may belong to a branch or area your role cannot open, or it no longer exists.' }
