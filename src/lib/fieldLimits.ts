/**
 * Round 16 (16 Dec, from the user: "That kind of checking every screen is required right?"). The line limits in lineLimits.ts
 * cover a document's quantity and price; this covers every other number and date box on every form, checked as you type:
 * - a money box (amount, salary, allowance, balance, debit, credit, cost, fee, limit…) at most 999,999,999.99;
 * - a quantity box (quantity, units, stock, reorder level…) at most 9,999,999;
 * - a box that cannot go below zero (min 0 or more) says so for a minus figure;
 * - a box kept to cents or to 3 or 4 places (step 0.01, 0.001, 0.0001) says how many decimals it takes;
 * - a box that holds no number at all (the browser could not read what was typed, or letters in a number box) asks for a number;
 * Number boxes are type number, and text boxes that bring up the number keypad (inputmode decimal or numeric).
 * - a date box with a day that cannot be real, or a year before 1900 or after 2100, asks for a real date;
 * - a text box with a format (phone, email, TRN, IBAN, SWIFT, Emirates ID, passport, PO Box, name…) follows its rule in
 *   fieldRules.ts (23 Dec). It is told by the box's label, or by data-check on the box ("off" where the form has its own check).
 *   A key the box can't hold, such as a letter or a 10th digit in a UAE mobile, is not taken; the note comes as the cursor leaves.
 * A note under the box says what is wrong, and the window's main button (save, post, create…) is held back with the cursor
 * on the first such box. Only boxes the user has changed are checked, so a record saved long ago still opens and saves.
 * The server refuses the same figures on its own (server/src/bodyLimits.ts).
 */
import { getLang } from './i18n'
import { isQtyBox, isPriceBox } from './lineLimits'
import { rangeOf, rangeProblem, takesKey, textKindOf, textProblem, type TextKind } from './fieldRules'

export const MONEY_MAX = 999_999_999.99
export const QTY_MAX = 9_999_999
export const YEAR_MIN = 1900
export const YEAR_MAX = 2100

const MONEY = /\b(amount|price|cost|salary|basic|allowances?|total|balance|debit|credit|paid|payment|receipt|value|fee|charges?|limit|budget|target|advance|deduction|bonus|wage|rent|deposit|expense|fine|cheque|cash|loan|proceeds|salvage)\b/i
const QTY = /\b(qty|quantity|units|pieces|stock|reorder|minimum level|maximum level|safety stock|on hand)\b/i
const NOT = /(%|percent|\brate\b|days?\b|hours?\b|months?\b|years?\b|weeks?\b|\bno\.?\b|number|code|ratio|terms|digits|places|count of)/i

/** The words that name a box: its own label, else the name of the field it sits in (never the field's help text), and its test id. */
export function labelOf(t: HTMLInputElement): string {
  const field = t.closest<HTMLElement>('.field')
  const name = [t.getAttribute('aria-label'), field?.dataset.label, t.labels?.[0]?.textContent, t.placeholder].find(x => x && x.trim()) ?? ''
  return `${name} ${(t.dataset.testid ?? '').replace(/-/g, ' ')}`.trim()
}
const CURRENCY = /\b(AED|USD|SAR|QAR|OMR|KWD|BHD|EUR|GBP|INR)\b/
export function kindOf(label: string): 'money' | 'qty' | null {
  // a figure in a currency is money, whatever else the label says ("Basic salary (AED a month)")
  if (CURRENCY.test(label) && !/%|percent|\brate\b/i.test(label)) return 'money'
  if (NOT.test(label)) return null
  if (QTY.test(label)) return 'qty'
  if (MONEY.test(label)) return 'money'
  return null
}
const fmt = (n: number, dp: number) => n.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp })
const decimalsOf = (s: string) => { const m = /\.(\d+)$/.exec(s.trim()); return m ? m[1]!.length : 0 }

export type Problem = string | null
/** What is wrong with a number box's text, given what the box is. Exported for the unit tests. */
export function numberProblem(text: string, o: { kind: 'money' | 'qty' | null; min?: number | null; step?: string | null; badInput?: boolean }, ar = false): Problem {
  if (o.badInput) return ar ? 'أدخل رقمًا.' : 'Enter a number.'
  const s = text.trim().replace(/,/g, '')
  if (!s) return null
  const n = Number(s)
  if (!Number.isFinite(n)) return ar ? 'أدخل رقمًا.' : 'Enter a number.'
  if (o.kind === 'money' && Math.abs(n) > MONEY_MAX) return ar ? `القيمة كبيرة جدًا. الحد الأقصى ${fmt(MONEY_MAX, 2)}.` : `Too large. It can be at most ${fmt(MONEY_MAX, 2)}.`
  if (o.kind === 'qty' && Math.abs(n) > QTY_MAX) return ar ? `القيمة كبيرة جدًا. الحد الأقصى ${fmt(QTY_MAX, 0)}.` : `Too large. It can be at most ${fmt(QTY_MAX, 0)}.`
  if (n < 0 && o.min != null && o.min >= 0) return ar ? 'لا يمكن أن تكون أقل من صفر.' : 'This cannot be below zero.'
  const m = /^0\.(0*)1$/.exec(o.step ?? '')
  if (m) { const dp = m[1]!.length + 1; if (decimalsOf(s) > dp) return ar ? `استخدم ${dp} منازل عشرية على الأكثر.` : `Use at most ${dp} decimal places.` }
  return null
}
/** What is wrong with a date box: a day that cannot be real, or a year outside 1900 to 2100. Exported for the unit tests. */
export function dateProblem(value: string, badInput = false, ar = false): Problem {
  const say = ar ? `أدخل تاريخًا صحيحًا بين ${YEAR_MIN} و${YEAR_MAX}.` : `Enter a real date between ${YEAR_MIN} and ${YEAR_MAX}.`
  if (badInput) return say
  if (!value) return null
  const m = /^(\d{4,})-(\d{2})-(\d{2})$/.exec(value)
  if (!m) return null
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3])
  if (y < YEAR_MIN || y > YEAR_MAX || mo < 1 || mo > 12 || d < 1 || d > new Date(Date.UTC(y, mo, 0)).getUTCDate()) return say
  return null
}

const usable = (t: unknown): t is HTMLInputElement => t instanceof HTMLInputElement && !t.disabled && !t.readOnly
const isDateBox = (t: HTMLInputElement) => t.type === 'date'
/** the box's own label, alone: only a box inside a form field has one */
const fieldLabel = (t: HTMLInputElement) => t.closest<HTMLElement>('.field')?.dataset.label ?? ''
/** the format a text box follows, if any */
function textKind(t: HTMLInputElement): TextKind | null {
  if (!/^(text|email|tel)$/.test(t.type) || t.dataset.check === 'off') return null
  return (t.dataset.check as TextKind | undefined) ?? textKindOf(fieldLabel(t))
}
/** the calling code kept in its own box beside a phone */
const callingCodeBox = (t: HTMLInputElement) => container(t).querySelector<HTMLInputElement>('.field[data-label="Calling code"] input')
/** a number box: type number, a text box that brings up the number keypad (inputmode decimal or numeric), or one whose label says a figure is wanted */
const isFieldNum = (t: HTMLInputElement) => (t.type === 'number' || (t.type === 'text' && !textKind(t)
  && (/^(decimal|numeric)$/.test(t.inputMode) || !!rangeOf(fieldLabel(t)) || (CURRENCY.test(fieldLabel(t)) && kindOf(fieldLabel(t)) === 'money')))) && !t.classList.contains('qty-mix')
/** a document line's quantity or price: lineLimits.ts says when it is too large; this still says when it is below zero or too precise */
const isLineBox = (t: HTMLInputElement) => t.type === 'number' && (isQtyBox(t) || isPriceBox(t))

function problemOf(t: HTMLInputElement, ar: boolean): Problem {
  if (isDateBox(t)) return dateProblem(t.value, !!t.validity?.badInput, ar)
  const kind = textKind(t)
  if (kind) return textProblem(kind, t.value, { code: callingCodeBox(t)?.value }, ar) || null
  if (!isFieldNum(t)) return null
  const min = t.getAttribute('min')
  return numberProblem(t.value, { kind: isLineBox(t) ? null : kindOf(labelOf(t)), min: min === null || min === '' ? null : Number(min), step: t.getAttribute('step'), badInput: t.type === 'number' ? !!t.validity?.badInput : /[a-z]/i.test(t.value) }, ar)
    || rangeProblem(fieldLabel(t), t.value, ar) || null
}
/** said only once the cursor leaves the box: a number or address half typed is not wrong yet */
const waits = (t: HTMLInputElement) => !!textKind(t) || Number(t.value) < (rangeOf(fieldLabel(t))?.min ?? -Infinity)

let seq = 0
function show(t: HTMLInputElement, p: Problem) {
  const id = t.dataset.fieldNote
  let note = id ? document.getElementById(id) : null
  if (!p) {
    note?.remove()
    if (id) {
      const left = (t.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(x => x && x !== id).join(' ')
      if (left) t.setAttribute('aria-describedby', left); else t.removeAttribute('aria-describedby')
      delete t.dataset.fieldNote
    }
    // the line limits may still hold the box as wrong: leave it marked for them
    if (t.dataset.fieldBad) { delete t.dataset.fieldBad; if (!t.dataset.limitBad) { t.removeAttribute('aria-invalid'); t.classList.remove('input-bad') } }
    return
  }
  if (!note) {
    note = document.createElement('small')
    note.id = `field-limit-${++seq}`
    note.setAttribute('role', 'status')
    note.className = 'line-limit-note line-limit-error'
    note.setAttribute('data-testid', 'field-limit-error')
    t.dataset.fieldNote = note.id
    t.setAttribute('aria-describedby', [note.id, t.getAttribute('aria-describedby') ?? ''].filter(Boolean).join(' '))
    t.insertAdjacentElement('afterend', note)
  }
  note.textContent = p
  t.setAttribute('aria-invalid', 'true'); t.classList.add('input-bad'); t.dataset.fieldBad = '1'
}
function check(t: HTMLInputElement): boolean { const p = problemOf(t, getLang() === 'ar'); show(t, p); return !!p }

const container = (el: Element) => el.closest<HTMLElement>('.drawer, [aria-modal="true"], main') ?? document.body

export function installFieldLimits(doc: Document = document) {
  const onType = (e: Event) => {
    const t = e.target
    if (!usable(t)) return
    // the calling code decides how long the phone beside it is
    if (fieldLabel(t) === 'Calling code') {
      const phone = container(t).querySelector<HTMLInputElement>('.field[data-label="Phone"] input')
      if (phone && usable(phone) && phone.dataset.fieldTouched && e.type !== 'input') check(phone)
      return
    }
    if (!(isDateBox(t) || textKind(t) || isFieldNum(t))) return
    t.dataset.fieldTouched = '1'
    if (e.type === 'input' && !t.dataset.fieldNote && waits(t)) return
    check(t)
  }
  // a single key the box cannot hold is not taken; pasted or filled text is left as it came, and checked
  doc.addEventListener('beforeinput', e => {
    const t = e.target, key = (e as InputEvent).data
    if (!usable(t) || (e as InputEvent).inputType !== 'insertText' || !key || key.length !== 1 || t.selectionStart === null) return
    const kind = textKind(t)
    if (kind && !takesKey(kind, key, t.value.slice(0, t.selectionStart) + key + t.value.slice(t.selectionEnd ?? t.selectionStart), callingCodeBox(t)?.value)) e.preventDefault()
  }, true)
  doc.addEventListener('input', onType, true)
  doc.addEventListener('change', onType, true)
  // a date box the browser cannot read fires no input event when it empties: check it as the cursor leaves
  doc.addEventListener('focusout', e => { const t = e.target; if (usable(t) && (t.dataset.fieldTouched || t.validity?.badInput)) onType(e) }, true)
  doc.addEventListener('click', e => {
    const b = (e.target as Element | null)?.closest?.('button')
    if (!b || b.disabled || b.closest('tr')) return
    const main = b.classList.contains('btn-primary') || /^(save|post|create|record|submit|approve|confirm)\b/i.test((b.textContent ?? '').trim())
    if (!main) return
    const boxes = [...container(b).querySelectorAll<HTMLInputElement>('input[data-field-touched]')].filter(usable)
    let first: HTMLInputElement | null = null
    for (const t of boxes) if (check(t) && !first) first = t
    if (!first) return
    e.preventDefault(); e.stopImmediatePropagation()
    first.focus()
    first.scrollIntoView?.({ block: 'center' })
  }, true)
}
