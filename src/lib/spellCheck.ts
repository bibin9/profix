import { AUTO_CORRECT } from './autoCorrectWords'

/**
 * Spell check and auto correction in description boxes (16 Dec: "Can we add spell check in description fields",
 * "And auto correction").
 *
 * Every free-text box where people write sentences (description, notes, remarks, narration, memo, reason, terms,
 * message, purpose, comments, instructions) is marked spellcheck="true", so the browser underlines a misspelt word
 * and offers corrections on right-click (long-press on a phone), in the languages set in the browser or device.
 * Chrome and Edge check single-line boxes only when asked; Firefox checks only multi-line ones by default, so the
 * mark is what turns it on for every screen and browser.
 *
 * Codes, numbers, names, emails, phone numbers, references (a supplier delivery note number) and search boxes are
 * left alone, so they are not underlined. A box whose screen already says spellCheck itself (true or false) keeps
 * that. Runs once for the whole app, so every form, popup and document line (and any new one) is covered.
 *
 * Auto correction, in the same boxes only: when a word is finished (space, Enter or punctuation), a common slip
 * from the list in autoCorrectWords.ts is put right as you type ("teh " becomes "the ", "recieved," becomes
 * "received,", "i " becomes "I "), keeping capitals ("Teh" to "The", "TEH" to "THE"). A note under the box says what
 * changed; Backspace straight after puts back what you typed, and that word is then left alone in that box. Phones
 * and Safari also get their own keyboard correction and a capital at the start of a sentence (autocorrect,
 * autocapitalize). Codes such as FC-TEH or a word inside an email or web address are never changed.
 */

/** Words in a box's label, name or hint that mean "write a sentence here" (English, and Arabic for the Arabic screens). */
const FREE_TEXT = /\b(subject|what do they need|desc|descriptions?|notes?|remarks?|narrations?|memo|reasons?|terms|messages?|purpose|comments?|about|instructions?|outcome|details|explanation|what for|used for|where from|why)\b|وصف|ملاحظ|سبب|شروط|رسالة|الغرض|تعليق|البيان/i
/** A label that is exactly this means the same (Group's "For", e.g. "For: shared warehouse rent"). */
const WHOLE = /^(for|what for\??|why\??)$/i
/** Words that mean a code, number or reference: not a sentence, even when one of the words above is there too. */
const NOT_TEXT = /\b(delivery note|note no|note number|ref|reference|code|sku|barcode|serial|e-?mail|phone|mobile|url|website|iban|swift|trn|vat no|bank|json|pasted?|punch|log|search|find|filter|password|key|token|days|qty|quantity|rate|amount|price)\b/i

/** Input types the browser can spell check: plain text boxes only (not number, date, email, search, password…). */
const TEXT_TYPES = new Set(['text', ''])

export interface SpellBox { tag: string; type?: string; readOnly?: boolean; labels: string[] }

/** True when this box is for free text people write in sentences, so it should be spell checked. */
export function wantsSpellCheck(b: SpellBox): boolean {
  const tag = b.tag.toLowerCase()
  if (tag !== 'textarea' && !(tag === 'input' && TEXT_TYPES.has((b.type ?? '').toLowerCase()))) return false
  if (b.readOnly) return false
  const names = b.labels.map(s => s.replace(/\*/g, '').trim()).filter(Boolean)
  if (!names.length) return false
  if (names.some(n => NOT_TEXT.test(n.replace(/[-_]/g, ' ')))) return false
  return names.some(n => FREE_TEXT.test(n.replace(/[-_]/g, ' ')) || WHOLE.test(n))
}

/** What a box is called: its form label (English name kept in data-label), table column, aria-label, placeholder, name, test id. */
function labelsOf(el: HTMLInputElement | HTMLTextAreaElement): string[] {
  const out: string[] = []
  const field = el.closest<HTMLElement>('label.field, .field')
  if (field) out.push(field.dataset.label ?? field.querySelector('.field-label')?.textContent ?? '')
  const own = el.closest('label')
  if (own && own !== field) out.push(own.querySelector('span')?.textContent ?? '')
  if (el.id) for (const l of Array.from(el.ownerDocument.querySelectorAll(`label[for="${CSS.escape(el.id)}"]`))) out.push(l.textContent ?? '')
  // a box in a table cell is named by its column heading
  const cell = el.closest('td')
  const table = cell?.closest('table')
  if (cell && table) { const th = table.querySelectorAll('thead th')[(cell as HTMLTableCellElement).cellIndex]; if (th) out.push(th.textContent ?? '') }
  out.push(el.getAttribute('aria-label') ?? '', el.getAttribute('name') ?? '', el.dataset.testid ?? '')
  // the hint inside the box is used only when nothing else names it
  if (!out.some(s => s.trim())) out.push(el.getAttribute('placeholder') ?? '')
  return out
}

/** Mark one box. A box the screen marked itself is left as it is; one marked here is looked at again when it changes. */
export function markSpellCheck(el: Element) {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return
  if (el.hasAttribute('spellcheck') && el.dataset.spellAuto === undefined) return
  const want = wantsSpellCheck({ tag: el.tagName, type: el instanceof HTMLInputElement ? el.getAttribute('type') ?? '' : undefined, readOnly: el.readOnly, labels: labelsOf(el) })
  if (want) {
    if (el.getAttribute('spellcheck') !== 'true') { el.setAttribute('spellcheck', 'true'); el.dataset.spellAuto = '' }
    if (el.dataset.spellAuto !== undefined) {
      if (!el.hasAttribute('autocorrect')) el.setAttribute('autocorrect', 'on')
      if (!el.hasAttribute('autocapitalize')) el.setAttribute('autocapitalize', 'sentences')
    }
  } else if (el.dataset.spellAuto !== undefined) {
    el.removeAttribute('spellcheck'); el.removeAttribute('autocorrect'); el.removeAttribute('autocapitalize'); delete el.dataset.spellAuto
  }
}

/** Keys that finish a word. "i" becomes "I" only before a space, so "i.e." is left alone. */
export const ENDS = new Set([' ', '\n', ',', '.', ';', ':', '!', '?', ')'])

export interface Correction { value: string; caret: number; from: string; to: string }

/** The correction for the word just finished before the caret, or null. "keep" holds words the user put back. */
export function autoCorrect(value: string, caret: number, keep: ReadonlySet<string> = new Set()): Correction | null {
  const end = value[caret - 1]
  if (caret < 2 || end === undefined || !ENDS.has(end)) return null
  const head = value.slice(0, caret - 1)
  const m = /([A-Za-z']+)$/.exec(head)
  if (!m) return null
  const word = m[1]!
  const start = head.length - word.length
  // part of a code, number, email or web address (FC-TEH, a@teh.com, x/teh): leave it
  if (start > 0 && /[\w@/\\\-.&#]/.test(value[start - 1]!)) return null
  const low = word.toLowerCase()
  if (keep.has(low)) return null
  const fix = AUTO_CORRECT[low]
  if (!fix || fix === word) return null
  if (low === 'i' && end !== ' ' && end !== '\n') return null
  let to: string
  if (word === low) to = fix
  else if (word.length > 1 && word === word.toUpperCase()) to = fix.toUpperCase()
  else if (word[0] === word[0]!.toUpperCase() && word.slice(1) === word.slice(1).toLowerCase()) to = fix[0]!.toUpperCase() + fix.slice(1)
  else return null // mixed case such as tEh: probably on purpose
  if (to === word) return null
  return { value: value.slice(0, start) + to + value.slice(head.length), caret: caret - word.length + to.length, from: word, to }
}

/** Put a new value in a box so the screen's own code sees it, as if typed. */
function setTyped(el: HTMLInputElement | HTMLTextAreaElement, value: string, caret: number) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
  try { el.setSelectionRange(caret, caret) } catch { /* not a text box */ }
}

let note: HTMLElement | null = null
let noteTimer = 0
export function hideNote() { if (note) { note.remove(); note = null } window.clearTimeout(noteTimer) }
export function showNote(el: HTMLElement, text: string) {
  hideNote()
  const r = el.getBoundingClientRect()
  note = el.ownerDocument.createElement('div')
  note.className = 'ac-note'
  note.setAttribute('role', 'status')
  note.dataset.testid = 'autocorrect-note'
  note.textContent = text
  note.style.left = `${Math.max(4, r.left)}px`
  note.style.top = `${Math.min(window.innerHeight - 30, r.bottom + 4)}px`
  el.ownerDocument.body.appendChild(note)
  noteTimer = window.setTimeout(hideNote, 3500)
}

function installAutoCorrect(doc: Document) {
  let last: { el: HTMLInputElement | HTMLTextAreaElement; before: string; caret: number; after: string; word: string } | null = null
  const kept = new WeakMap<Element, Set<string>>()
  // after the screen has taken the key (bubbling to the document comes after React's own handler)
  doc.addEventListener('input', e => {
    const el = e.target
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return
    if (el.getAttribute('spellcheck') !== 'true' || el.dataset.spellAuto === undefined || el.readOnly) return
    const ie = e as InputEvent
    if (ie.inputType !== 'insertText' && ie.inputType !== 'insertLineBreak') return
    if (ie.isComposing) return
    const caret = el.selectionStart ?? el.value.length
    if (el.selectionEnd !== caret) return
    const c = autoCorrect(el.value, caret, kept.get(el))
    if (!c) return
    const before = el.value
    setTyped(el, c.value, c.caret)
    last = { el, before, caret, after: c.value, word: c.from.toLowerCase() }
    showNote(el, `Corrected “${c.from}” to “${c.to}”. Backspace to undo`)
  })
  doc.addEventListener('keydown', e => {
    if (!last) return
    const l = last
    if (e.key === 'Backspace' && e.target === l.el && l.el.value === l.after && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault()
      last = null
      const k = kept.get(l.el) ?? new Set<string>()
      k.add(l.word); kept.set(l.el, k)
      setTyped(l.el, l.before, l.caret)
      showNote(l.el, `Kept “${l.before.slice(0, l.caret - 1).match(/[A-Za-z']+$/)?.[0] ?? ''}” as typed`)
      return
    }
    if (e.key !== 'Shift') { last = null; if (e.key !== 'Backspace') hideNote() }
  }, true)
  doc.addEventListener('focusout', () => { last = null; hideNote() })
}

function markAll(root: ParentNode) {
  if (root instanceof Element && root.matches('input, textarea')) markSpellCheck(root)
  for (const el of Array.from(root.querySelectorAll('input, textarea'))) markSpellCheck(el)
}

export function installSpellCheck(doc: Document = document) {
  if (typeof MutationObserver === 'undefined') return
  let queued = new Set<ParentNode>()
  let timer = 0
  const flush = () => { timer = 0; const q = queued; queued = new Set(); for (const r of q) if (r instanceof Node && r.isConnected) markAll(r) }
  const queue = (r: ParentNode) => { queued.add(r); if (!timer) timer = window.setTimeout(flush, 0) }
  new MutationObserver(recs => {
    for (const r of recs) {
      if (r.type === 'childList') { for (const n of Array.from(r.addedNodes)) if (n instanceof HTMLElement) queue(n) }
      // a label, column or box that changes (a form that switches mode) is looked at again
      else if (r.target instanceof Element) queue(r.target.closest('label, td') ?? r.target)
    }
  }).observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-label', 'aria-label', 'type', 'readonly'] })
  // a box that gets focus is checked straight away too, in case it changed without a new element
  doc.addEventListener('focusin', e => { if (e.target instanceof Element) markSpellCheck(e.target) })
  installAutoCorrect(doc)
  if (doc.body) markAll(doc.body)
}
