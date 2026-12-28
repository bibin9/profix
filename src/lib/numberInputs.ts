/**
 * Number boxes (quantity, rate, amount): a box that shows 0 is selected when it gets focus, so the first key replaces
 * the 0 instead of typing after it (UAT 8 Dec: "by default zero coming, not going automatically"). A leading zero
 * typed in front of a digit ("05") is dropped as you type. Runs once for the whole app.
 * UAT 16 Dec: the same for a box that already holds a number (a quantity of 1, a rate of 12): a click selects it, so the
 * user types the new number straight away, with no backspace or delete.
 */
export function installNumberInputs(doc: Document = document) {
  const isNum = (t: EventTarget | null): t is HTMLInputElement => t instanceof HTMLInputElement && t.type === 'number' && !t.readOnly && !t.disabled
  doc.addEventListener('focusin', e => {
    const t = e.target
    if (!isNum(t)) return
    // after a click the browser places the caret on mouse-up, which would undo the selection: select once more just after
    // once the user types or clears the box, nothing selects it again: on a slow machine a late select would swallow the
    // digits already typed (typing 10 into an emptied box gave 0)
    let typed = false
    const onInput = () => { typed = true }
    t.addEventListener('input', onInput)
    // left: a select still waiting from this visit must not fall on what is typed on the next one (28 Dec, 75 came out as 5)
    t.addEventListener('blur', () => { typed = true; t.removeEventListener('input', onInput) }, { once: true })
    const sel = () => { if (!typed && doc.activeElement === t && t.value !== '') t.select() }
    sel(); setTimeout(sel, 0)
    // a slow click lets go after that: the mouse-up that ends the click that focused the box keeps the selection
    const at = Date.now()
    t.addEventListener('mouseup', ev => { if (!typed && Date.now() - at < 1000 && doc.activeElement === t) { ev.preventDefault(); sel() } }, { once: true })
  })
  doc.addEventListener('input', e => {
    const t = e.target
    if (!isNum(t)) return
    const v = t.value
    // "05" becomes "5", "007" becomes "7"; "0.5" and "0" stay
    if (/^0\d/.test(v)) { const n = v.replace(/^0+(?=\d)/, ''); if (n !== v) t.value = n }
  }, true)
}
