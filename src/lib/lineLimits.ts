/**
 * Round 16 (16 Dec, from the user: a purchase bill took a quantity of 232,222,222,222 and showed a line of AED 868 billion,
 * with Save still on). Every document line, on every document, now has sensible limits, checked as you type:
 * - a quantity at most 9,999,999 and a price at most 99,999,999.99, with a note under the box that says so;
 * - a line (quantity times price) at most 99,999,999.99, with the same note;
 * - a line of a million or more gets a quiet note to check the quantity and price, and can still be saved.
 * A save, post or other main button in the same window is held back while a line is over a limit, and the cursor goes to
 * that box. The server refuses the same lines on its own (QTY_MAX and LINE_MAX in server/src/money.ts), so nothing slips
 * past a page that misses this check. Runs once for the whole app, like installNumberInputs.
 */
export const QTY_MAX = 9_999_999
export const LINE_MAX = 99_999_999.99
export const LINE_CHECK = 1_000_000

import { getLang } from './i18n'

const fmt = (n: number, dp = 2) => n.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp })
const isNum = (t: unknown): t is HTMLInputElement => t instanceof HTMLInputElement && (t.type === 'number' || t.classList.contains('qty-mix')) && !t.disabled
/** a document line's quantity box: by its test id or its label */
export const isQtyBox = (t: HTMLInputElement) => /(^|-)qty(-|$)/i.test(t.dataset.testid ?? '') || /^(bill |transfer |receive |issue |return )?(quantity|qty)\b/i.test(t.getAttribute('aria-label') ?? '')
/** a document line's price or amount box: in a line table, labelled as a price, rate, cost or amount (never a discount or a percentage) */
export const isPriceBox = (t: HTMLInputElement) => t.type === 'number' && !!t.closest('tr') && !isQtyBox(t)
  && /(price|rate|cost|amount)/i.test(t.getAttribute('aria-label') ?? '') && !/(disc|%|percent|vat rate|tax rate)/i.test(t.getAttribute('aria-label') ?? '')
const valueOf = (t: HTMLInputElement) => { const n = Number(String(t.value).replace(/,/g, '')); return Number.isFinite(n) ? n : 0 }

type Verdict = { level: 'error' | 'check'; text: string } | null
/** What to say about one box, given its line. Exported for the unit tests. */
export function verdict(kind: 'qty' | 'price', value: number, lineAmount: number | null, ar = false): Verdict {
  const big = (max: string) => ar ? `القيمة كبيرة جدًا. الحد الأقصى للسطر الواحد ${max}.` : `Too large. One line can hold at most ${max}.`
  if (kind === 'qty' && value > QTY_MAX) return { level: 'error', text: big(fmt(QTY_MAX, 0)) }
  if (kind === 'price' && value > LINE_MAX) return { level: 'error', text: big(fmt(LINE_MAX)) }
  if (lineAmount != null && lineAmount > LINE_MAX) return { level: 'error', text: ar ? `مبلغ هذا السطر ${fmt(lineAmount)}، وهو أكثر من الحد ${fmt(LINE_MAX)} للسطر الواحد. راجع الكمية والسعر.` : `This line comes to ${fmt(lineAmount)}, more than the ${fmt(LINE_MAX)} one line can hold. Check the quantity and price.` }
  if (lineAmount != null && lineAmount >= LINE_CHECK) return { level: 'check', text: ar ? `مبلغ هذا السطر ${fmt(lineAmount)}. راجع الكمية والسعر قبل الحفظ.` : `This line comes to ${fmt(lineAmount)}. Check the quantity and price before you save.` }
  return null
}

/** While a line is over its limit, hides what is inside its amount and inside the window's totals (styles.css shows a dash
 *  and a note in their place). These two rules end in "any element" after a :has(), which makes the browser restyle the
 *  whole page at every small change, so they are added only when a line first goes over its limit and not for everyone
 *  all day (performance report, 25 Dec). */
let hiding = false
function hideOverLimitAmounts() {
  if (hiding) return
  hiding = true
  const rules = document.createElement('style')
  rules.dataset.lineLimits = ''
  rules.textContent = `tr:has(input[data-limit-bad]) > :is(td.lc-net, td[data-line-amount]) > * { display: none; }
:is(.drawer, main):has(input[data-limit-bad]) :is(.totals, .paper-totals, [data-line-total]) > * { display: none; }`
  document.head.appendChild(rules)
}

let seq = 0
function noteFor(box: HTMLInputElement, v: Verdict) {
  const id = box.dataset.limitNote
  let note = id ? document.getElementById(id) : null
  if (!v) {
    if (note) note.remove()
    if (id) {
      const left = (box.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(x => x && x !== id).join(' ')
      if (left) box.setAttribute('aria-describedby', left); else box.removeAttribute('aria-describedby')
      delete box.dataset.limitNote
    }
    // the field limits may still hold the box as wrong (below zero, too many decimals): leave it marked for them
    if (box.dataset.limitBad) { delete box.dataset.limitBad; if (!box.dataset.fieldBad) { box.removeAttribute('aria-invalid'); box.classList.remove('input-bad') } }
    return
  }
  if (!note) {
    note = document.createElement('small')
    note.id = `line-limit-${++seq}`
    note.setAttribute('role', 'status')
    box.dataset.limitNote = note.id
    const before = box.getAttribute('aria-describedby') ?? ''
    box.setAttribute('aria-describedby', [note.id, before].filter(Boolean).join(' '))
    ;(box.closest('.qty-inline') ?? box).insertAdjacentElement('afterend', note)
  }
  note.className = `line-limit-note ${v.level === 'error' ? 'line-limit-error' : 'line-limit-check'}`
  note.setAttribute('data-testid', v.level === 'error' ? 'line-limit-error' : 'line-limit-check')
  note.textContent = v.text
  if (v.level === 'error') { hideOverLimitAmounts(); box.setAttribute('aria-invalid', 'true'); box.classList.add('input-bad'); box.dataset.limitBad = '1' }
  else if (box.dataset.limitBad) { delete box.dataset.limitBad; if (!box.dataset.fieldBad) { box.removeAttribute('aria-invalid'); box.classList.remove('input-bad') } }
}

/** Check one line (a table row, or the box alone outside a table) and put each note under the box it is about. */
function checkLine(from: HTMLInputElement): boolean {
  const row = from.closest('tr')
  const boxes = row ? [...row.querySelectorAll<HTMLInputElement>('input')].filter(isNum) : [from]
  const qty = boxes.find(isQtyBox), price = boxes.find(isPriceBox)
  const line = qty && price ? valueOf(qty) * valueOf(price) : null
  let bad = false
  const ar = getLang() === 'ar'
  const qv = qty ? verdict('qty', valueOf(qty), null, ar) : null
  const pv = price ? verdict('price', valueOf(price), null, ar) : null
  // a box that is itself too large says so; otherwise the line's total speaks on the quantity box
  const lv = !qv && !pv && line != null ? verdict('qty', 0, Math.round(line * 100) / 100, ar) : null
  if (qty) { noteFor(qty, qv ?? lv); bad ||= (qv ?? lv)?.level === 'error' }
  if (price) { noteFor(price, pv); bad ||= pv?.level === 'error' }
  return bad
}

const container = (el: Element) => el.closest<HTMLElement>('.drawer, [aria-modal="true"], main') ?? document.body
const guarded = (root: ParentNode) => [...root.querySelectorAll<HTMLInputElement>('input')].filter(x => isNum(x) && (isQtyBox(x) || isPriceBox(x)))

/**
 * 17 Dec (screen recording of a purchase bill): a line's quantity or price box is narrow, so a long number showed only
 * its last digits ("000000") and the user could not see what they had typed. While such a box has focus and its number
 * is longer than the box, the box widens over its neighbour, as the mixed-units box does, and goes back on leaving it.
 * Its place in the row keeps its width (a negative margin takes back what it grew), so no column moves. Not on a phone,
 * where the line cards give the box the whole width. The mixed-units box has its own growth and is left alone.
 */
let measure: CanvasRenderingContext2D | null | undefined
function textWidth(box: HTMLInputElement, text: string) {
  const cs = getComputedStyle(box)
  try { measure ??= document.createElement('canvas').getContext('2d') } catch { measure = null }
  if (!measure) return text.length * (parseFloat(cs.fontSize) || 13) * 0.62
  measure.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
  return measure.measureText(text).width
}
export function shrinkBox(box: HTMLInputElement) {
  if (!box.classList.contains('line-box-grown')) return
  box.classList.remove('line-box-grown')
  box.style.removeProperty('width'); box.style.removeProperty('margin-inline-start'); box.style.removeProperty('margin-inline-end')
}
export function growBox(box: HTMLInputElement) {
  if (box.classList.contains('qty-mix') || !box.closest('tr') || (box.ownerDocument.defaultView?.innerWidth ?? 0) <= 760) { shrinkBox(box); return }
  const grown = box.classList.contains('line-box-grown')
  const rest = grown ? Number(box.dataset.restWidth) || box.offsetWidth : box.offsetWidth
  if (!rest) return
  box.dataset.restWidth = String(rest)
  const cs = getComputedStyle(box)
  // padding, border and the number spinner, with a little room for the caret
  const frame = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) + (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.borderRightWidth) || 0) + (box.type === 'number' ? 22 : 6)
  const need = Math.ceil(textWidth(box, String(box.value)) + frame)
  if (need <= rest) { shrinkBox(box); return }
  const width = Math.min(need, 360)
  box.classList.add('line-box-grown')
  box.style.width = `${width}px`
  // a tablet scrolls the lines sideways, so a box growing to the start was cut at the card edge: there it grows to the end
  const tablet = (box.ownerDocument.defaultView?.innerWidth ?? 0) < 1200
  box.style.removeProperty(tablet ? 'margin-inline-start' : 'margin-inline-end')
  box.style.setProperty(tablet ? 'margin-inline-end' : 'margin-inline-start', `${rest - width}px`)
}

export function installLineLimits(doc: Document = document) {
  const lineBox = (t: EventTarget | null): t is HTMLInputElement => isNum(t) && (isQtyBox(t) || isPriceBox(t))
  const onType = (e: Event) => { const t = e.target; if (lineBox(t)) { checkLine(t); if (t === doc.activeElement) growBox(t) } }
  doc.addEventListener('input', onType, true)
  doc.addEventListener('change', onType, true)
  doc.addEventListener('focusin', e => { if (lineBox(e.target)) growBox(e.target) }, true)
  doc.addEventListener('focusout', e => { if (e.target instanceof HTMLInputElement) shrinkBox(e.target) }, true)
  // the window's main buttons (save, post, create, approve…) wait until every line is within its limits
  doc.addEventListener('click', e => {
    const b = (e.target as Element | null)?.closest?.('button')
    if (!b || b.disabled || b.closest('tr')) return
    const main = b.classList.contains('btn-primary') || /^(save|post|create|record|submit|approve|confirm)\b/i.test((b.textContent ?? '').trim())
    if (!main) return
    const root = container(b)
    const boxes = guarded(root)
    if (!boxes.length) return
    let first: HTMLInputElement | null = null
    for (const x of boxes) if (checkLine(x) && !first) first = boxes.find(y => y.dataset.limitBad && (y.closest('tr') ?? y) === (x.closest('tr') ?? x)) ?? x
    if (!first) return
    e.preventDefault(); e.stopImmediatePropagation()
    first.focus()
    first.scrollIntoView?.({ block: 'center' })
  }, true)
}
