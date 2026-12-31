import { Children, isValidElement, cloneElement, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject, type SelectHTMLAttributes } from 'react'
import { useApp, type DrawerSpec } from '../lib/store'
import type { AccountType, ModuleId, PermAction } from '../lib/types'
import { uid } from '../lib/util'
import { t as tr, tf } from '../lib/i18n'
import { RecordInfo } from './RecordPreview'
import { newOptionText } from '../lib/masterSave'
import type { RecKind } from '../lib/preview/records'

export type MasterKind = 'customer' | 'supplier' | 'item' | 'warehouse' | 'account' | 'unit' | 'bank' | 'branch' | 'salesman' | 'campaign' | 'contact' | 'bom'
const NEW = '__new__'
/** The kinds whose chosen record has a preview card (13 Dec). */
const PREVIEW: Partial<Record<MasterKind, RecKind>> = { customer: 'customer', supplier: 'supplier', item: 'item', warehouse: 'warehouse' }
const KINDS: Record<MasterKind, { label: string; perm: [ModuleId, PermAction]; also?: [ModuleId, PermAction]; /** BRD BR-07: picked only, never created from a document, when the company switches "+ New" off for customers and
 *  suppliers (Settings › Customers and suppliers). 20 Dec: "+ New" is offered again unless that switch is off. */ pickOnly?: boolean; make: (pick: string, accountType?: AccountType, partyId?: string) => DrawerSpec; open?: (id: string) => DrawerSpec }> = {
  customer: { label: 'customer', perm: ['crm', 'create'], pickOnly: true, make: pick => ({ kind: 'party-new', type: 'customers', pick }), open: id => ({ kind: 'party', type: 'customers', id }) },
  supplier: { label: 'supplier', perm: ['crm', 'create'], pickOnly: true, make: pick => ({ kind: 'party-new', type: 'suppliers', pick }), open: id => ({ kind: 'party', type: 'suppliers', id }) },
  item: { label: 'item', perm: ['inventory', 'create'], make: pick => ({ kind: 'item-new', pick }), open: sku => ({ kind: 'item', sku }) },
  warehouse: { label: 'warehouse', perm: ['branches', 'create'], make: pick => ({ kind: 'warehouse-new', pick }) },
  branch: { label: 'branch', perm: ['branches', 'create'], make: pick => ({ kind: 'branch-new', pick }) },
  unit: { label: 'unit', perm: ['inventory', 'create'], make: pick => ({ kind: 'unit-new', pick }) },
  account: { label: 'account', perm: ['finance', 'create'], make: (pick, type) => ({ kind: 'account-new', pick, type }) },
  // server only: a bank account with its details makes its own bank ledger account
  bank: { label: 'bank account', perm: ['finance', 'create'], make: pick => ({ kind: 'bank-new', pick }) },
  // a salesman is set up by a sales manager: someone who may both create and post sales (UAT 8 Dec: "add salesman and new salesman")
  contact: { label: 'contact', perm: ['crm', 'create'], make: (pick, _type, partyId) => ({ kind: 'contact-new', pick, partyId: partyId ?? '' }) },
  campaign: { label: 'campaign', perm: ['crm', 'create'], make: pick => ({ kind: 'campaign-new', pick }) },
  bom: { label: 'bill of materials', perm: ['manufacturing', 'create'], make: pick => ({ kind: 'bom-new', pick }), open: id => ({ kind: 'bom', id }) },
  salesman: { label: 'salesman', perm: ['sales', 'post'], also: ['sales', 'create'], make: pick => ({ kind: 'salesman-new', pick }) },
}

let measureCtx: CanvasRenderingContext2D | null = null
/** Client feedback 16 Dec: a chosen name longer than its box (a long customer, supplier or item name) wraps onto more lines
 *  and shows in full instead of being cut off; a short one stays on one line, exactly as before. The list keeps its own
 *  <select> (search, keyboard, "+ New"); only the closed box shows the chosen name over it, on as many lines as it needs. */
/** the room a select keeps for its arrow, on the right */
const ARROW = 20
function useLongChoice(ref: RefObject<HTMLSelectElement | null>): { text: string; style: CSSProperties } | null {
  const [long, setLong] = useState<{ text: string; style: CSSProperties } | null>(null)
  const check = () => {
    const el = ref.current
    if (!el) return
    const text = el.selectedOptions[0]?.text ?? ''
    const cs = getComputedStyle(el)
    const padL = parseFloat(cs.paddingLeft) || 0, padR = Math.max(parseFloat(cs.paddingRight) || 0, 26)
    measureCtx = measureCtx ?? document.createElement('canvas').getContext('2d')
    // Chrome gives an empty font shorthand for a select: build it from the parts, or the canvas measures in its own 10px font
    // and a long name is never noticed (16 Dec UAT feedback, purchase bill)
    if (measureCtx) measureCtx.font = cs.font || `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
    // the browser's own arrow takes room beside the padding; in Safari the arrow is ours and sits inside the padding (styles.css)
    const arrow = cs.appearance === 'none' ? 0 : 18
    const wide = !!text && !!measureCtx && el.clientWidth > 0 && measureCtx.measureText(text).width > el.clientWidth - padL - Math.max(0, parseFloat(cs.paddingRight) || 0) - arrow + 0.5
    const bw = parseFloat(cs.borderLeftWidth) || 0
    const bg = cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent' ? cs.backgroundColor : 'var(--card)'
    // the full name sits over the select's own text, inside its border, leaving the arrow uncovered
    const next = wide ? { text, style: { paddingInlineStart: Math.max(0, (parseFloat(cs.paddingInlineStart) || padL) - bw), paddingInlineEnd: 4, paddingTop: cs.paddingTop, paddingBottom: cs.paddingBottom, margin: `${bw}px`, marginInlineEnd: Math.min(padR, ARROW), fontStyle: cs.fontStyle, fontWeight: cs.fontWeight, fontSize: cs.fontSize, fontFamily: cs.fontFamily, lineHeight: '1.3', background: bg, borderRadius: cs.borderRadius } as CSSProperties } : null
    setLong(prev => (prev?.text ?? null) === (next?.text ?? null) && (!!prev) === (!!next) ? prev : next)
  }
  useLayoutEffect(check)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => check()); ro.observe(el)
    el.addEventListener('change', check)
    return () => { ro.disconnect(); el.removeEventListener('change', check) }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- check reads the element each time
  }, [ref])
  return long
}

/** A plain dropdown whose chosen text wraps onto more lines when it is longer than the box (16 Dec), like MasterSelect.
 *  The select stays where it was, with its own class, so every layout rule written for it still applies: the full text
 *  is laid over it, and the select grows only in height, to fit that text. */
export function WrapSelect({ children, style, selRef, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { selRef?: { current: HTMLSelectElement | null } }) {
  const ref = useRef<HTMLSelectElement>(null)
  const textRef = useRef<HTMLSpanElement>(null)
  const baseH = useRef(0)
  const long = useLongChoice(ref)
  const [box, setBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null)
  const place = () => {
    const el = ref.current, tx = textRef.current
    if (!el || !tx || !long) { setBox(b => (b ? null : b)); return }
    const cs = getComputedStyle(el)
    const bw = parseFloat(cs.borderTopWidth) || 0
    if (!box) baseH.current = el.offsetHeight
    const endGap = ARROW // the select's own text runs up to its arrow: cover all of it
    const textH = tx.offsetHeight
    // the select grows to hold the wrapped text; the text sits inside its border, centred, leaving the arrow uncovered
    const need = Math.max(baseH.current, Math.ceil(textH + 2 * bw))
    const selH = Math.max(el.offsetHeight, need)
    const next = { left: el.offsetLeft, top: Math.round(el.offsetTop + (selH - textH) / 2 - bw), width: Math.max(0, el.offsetWidth - bw - endGap), height: need }
    setBox(b => (b && b.left === next.left && b.top === next.top && b.width === next.width && b.height === next.height ? b : next))
  }
  useLayoutEffect(place)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => place()); ro.observe(el); if (el.parentElement) ro.observe(el.parentElement)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- place reads the elements each time
  }, [])
  const testid = (rest as { 'data-testid'?: string })['data-testid']
  const minH = box ? Math.max(box.height, 0) : 0
  return <>
    <select ref={el => { ref.current = el; if (selRef) selRef.current = el }} {...rest} style={long && box ? { ...style, height: 'auto', minHeight: minH } : style}>{children}</select>
    {long && <span ref={textRef} className="ms-sel-text wrap-sel-text" aria-hidden="true" data-testid={testid ? `${testid}-full` : undefined}
      style={{ ...long.style, marginInlineEnd: ARROW, position: 'absolute', left: box?.left ?? 0, top: box?.top ?? 0, width: box ? box.width : undefined, boxSizing: 'border-box', visibility: box ? 'visible' : 'hidden' }}>{long.text}</span>}
  </>
}

/** A list that picks master data in a document. "+ New …" at the bottom adds a record without leaving the document
 *  (it opens on top, and is selected once saved); Open shows the chosen record's full details. */
export function MasterSelect({ kind, value, onChange, children, testid, accountType, groupId, noOpen, newOnServer, allowNew, partyId, ...rest }: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'value'> & {
  kind: MasterKind; value: string; onChange: (v: string) => void; testid?: string; accountType?: AccountType; /** The group a new ledger account starts under. */ groupId?: string; noOpen?: boolean
  /** "+ New" and Open only in the server build; the demo keeps the plain list it always had. */
  newOnServer?: boolean
  /** BR-07 limits pick-only to documents: a CRM record (contact, task) keeps "+ New" for customers and suppliers. */
  allowNew?: boolean
  /** The company a new contact works for. */
  partyId?: string
}) {
  const { can: canFn, openDrawer, picked, server, drawers, data } = useApp()
  const plain = (newOnServer || kind === 'bank') && !server
  const [token, setToken] = useState<string | null>(null)
  const k = KINDS[kind]
  // BR-07 now a company switch (20 Dec): customers and suppliers are pick-only on documents only while it is on
  const pickOnly = !!k.pickOnly && !!data.company.partyPickOnly
  const can = (m: ModuleId, a: PermAction) => !plain && (allowNew || !pickOnly) && canFn(m, a) && (!k.also || canFn(k.also[0], k.also[1]))
  const got = token ? picked[token] : undefined
  // the popup saved (got) or was closed: the cursor goes back to this list, on the same document (8 Dec)
  const selRef = useRef<HTMLSelectElement>(null)
  /** how many drawers were open with the popup on top: fewer means it was saved or closed */
  const depth = useRef(0)
  const refocus = () => setTimeout(() => selRef.current?.focus(), 0)
  useEffect(() => { if (got) { setToken(null); onChange(got) } }, [got, onChange])
  useEffect(() => { if (depth.current && drawers.length < depth.current) { depth.current = 0; refocus() } }, [drawers.length])
  // a list with no field label around it (Bill to on a sales document) still says what it picks to a screen reader (BRD BR-32)
  // (customers and suppliers: the party a document is for; branch and warehouse lists sit in labelled fields)
  useEffect(() => { const el = selRef.current; if (el && (kind === 'customer' || kind === 'supplier') && !el.getAttribute('aria-label') && !el.closest('label')) el.setAttribute('aria-label', tr(k.label.charAt(0).toUpperCase() + k.label.slice(1))) }, [kind, k.label])
  const long = useLongChoice(selRef)
  return (
    <span className="ms-pick">
      <span className={long ? 'ms-sel ms-long' : 'ms-sel'}>
      <select ref={selRef} title={can(k.perm[0], k.perm[1]) ? tf('Alt+C: create a new {what}', { what: tr(k.label) }) : undefined} {...rest} value={value} data-testid={testid} data-ms="" data-rec-kind={PREVIEW[kind]} onKeyDown={e => {
        if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyC' && can(k.perm[0], k.perm[1])) { e.preventDefault(); const t = uid('pick'); setToken(t); depth.current = drawers.length + 1; openDrawer({ ...k.make(t, accountType, partyId), ...(groupId ? { groupId } : {}), keep: true }) }
        rest.onKeyDown?.(e)
      }} onChange={e => {
        if (e.target.value !== NEW) { onChange(e.target.value); return }
        // the dropdown search leaves what was typed on the list (data-typed): the new record starts with it
        const typed = e.target.dataset.typed?.trim()
        const t = uid('pick'); setToken(t); depth.current = drawers.length + 1; openDrawer({ ...k.make(t, accountType, partyId), ...(groupId ? { groupId } : {}), keep: true, ...(typed ? { typed } : {}) })
      }}>
        {/* "+ New …" right under the blank "Choose …" line, so a long list never buries it (8 Dec) */}
        {withNewFirst(kind === 'warehouse' ? ownStores(children, data.warehouses, value) : children, can(k.perm[0], k.perm[1]) ? <option key={NEW} value={NEW}>{newOptionText(k.label)}</option> : null)}
      </select>
      {long && <span className="ms-sel-text" aria-hidden="true" style={long.style} data-testid={testid ? `${testid}-full` : undefined}>{long.text}</span>}
      </span>
      {value && PREVIEW[kind] && value !== NEW && <RecordInfo kind={PREVIEW[kind]!} id={value} testid={testid ? `${testid}-preview` : undefined} />}
      {value && k.open && !noOpen && !plain && <button type="button" className="link small" onClick={e => { e.preventDefault(); openDrawer({ ...k.open!(value), keep: true }) }} title={`Open this ${k.label}'s record`} data-testid={testid ? `${testid}-open` : undefined}>{tr('Open')}</button>}
    </span>
  )
}

/** Our stock held at a subcontractor's stays in the reports, but no document can use that store: it is left off the lists they pick from. */
function ownStores(children: ReactNode, stores: { id: string; subcontractor?: string }[], value: string): ReactNode {
  const away = new Set(stores.filter(w => w.subcontractor && w.id !== value).map(w => w.id))
  if (!away.size) return children
  const keep = (n: ReactNode): ReactNode => Children.toArray(n).flatMap(c => {
    if (!isValidElement<{ value?: string; children?: ReactNode }>(c)) return [c]
    if (c.type === 'option') return away.has(String(c.props.value)) ? [] : [c]
    return c.type === 'optgroup' ? [cloneElement(c, {}, keep(c.props.children))] : [c]
  })
  return keep(children)
}

/** The options with "+ New …" near the top: right after the first option. That first option is the blank "Choose …"
 *  line where the list has one; where it has none, it is the record a browser shows when nothing is chosen yet, so
 *  "+ New …" never becomes the shown value by itself. */
function withNewFirst(children: ReactNode, add: ReactNode): ReactNode {
  if (!add) return children
  const list = Children.toArray(children)
  return list.length ? [list[0], add, ...list.slice(1)] : [add]
}
