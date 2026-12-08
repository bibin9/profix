/**
 * Number boxes (quantity, rate, amount): a box that shows 0 is selected when it gets focus, so the first key replaces
 * the 0 instead of typing after it (UAT 8 Dec: "by default zero coming, not going automatically"). A leading zero
 * typed in front of a digit ("05") is dropped as you type. Runs once for the whole app.
 */
export function installNumberInputs(doc: Document = document) {
  const isNum = (t: EventTarget | null): t is HTMLInputElement => t instanceof HTMLInputElement && t.type === 'number' && !t.readOnly && !t.disabled
  doc.addEventListener('focusin', e => {
    const t = e.target
    if (!isNum(t)) return
    // after a click the browser places the caret on mouse-up, which would undo the selection: select once more just after
    const sel = () => { if (doc.activeElement === t && /^-?0(\.0*)?$/.test(t.value)) t.select() }
    sel(); setTimeout(sel, 0)
  })
  doc.addEventListener('input', e => {
    const t = e.target
    if (!isNum(t)) return
    const v = t.value
    // "05" becomes "5", "007" becomes "7"; "0.5" and "0" stay
    if (/^0\d/.test(v)) { const n = v.replace(/^0+(?=\d)/, ''); if (n !== v) t.value = n }
  }, true)
}
