import { useEffect } from 'react'
import { choose } from '../lib/selectKeys'
import { backspaceLeaves, blankChoice, clearsAndLeaves, emptyBox, emptyLine, fieldsOf, goBack, goTo, isField, isRemoveKey, leaveLines, lineAdder, lineArrow, lineOf, linesOf, onLineButton, onTouch, spacePresses, tableAddedTo } from '../lib/gridKeys'

/** Shown with the shortcut keys in Help. */
export const LINE_KEYS: { key: string; label: string }[] = [
  { key: '↓', label: 'Open the list of the dropdown you are in. Type to search, ↑ ↓ to move, Enter to pick' },
  { key: 'Tab', label: 'Next box. On a line: description, quantity, unit, price. Shift+Tab goes back' },
  { key: 'Enter', label: 'On a line: the next line. On the last line, or past its last box: a new line, ready to pick its item' },
  { key: 'Backspace', label: 'On a line: clear the box you came to and go back to the one before it. Shift+Tab goes back without clearing' },
  { key: 'Ctrl+D', label: 'Remove the line you are on (on a Mac, Cmd+D or Ctrl+D)' },
  { key: 'Ctrl+Z', label: 'On the lines: undo the last change, one step at a time' },
  { key: 'Ctrl+Y', label: 'On the lines: redo what was undone (also Ctrl+Shift+Z)' },
  { key: '↑ ↓', label: 'On the lines: the same box of the line above or below, with nothing cleared' },
  { key: 'Shift+Enter', label: 'The line above' },
  { key: 'Insert', label: 'Insert an item above the line you are on (also Ctrl+I, for a Mac without an Insert key)' },
  { key: 'Ctrl+H', label: 'Price history of the line you are on' },
  { key: 'Alt+O', label: 'Open the item of the line you are on, in a new tab' },
]

/** The keys of lib/gridKeys for every form: line tables without keys of their own, and Backspace anywhere on a form. */
export function GridKeys() {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || onTouch()) return
      const plainEnter = e.key === 'Enter' && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey
      // Tab went past the last line to its "Add line" button: Enter adds the line and the cursor goes to it
      if (e.target instanceof HTMLButtonElement && e.target.hasAttribute('data-grid-add')) {
        const add = e.target, table = tableAddedTo(add)
        if (e.key === 'Backspace' && !e.repeat && table) { e.preventDefault(); goBack(add); return }
        if (!plainEnter || !table) return
        e.preventDefault()
        if (!e.repeat) addLine(table, add)
        return
      }
      const button = onLineButton(e.target)
      // past the last box of a line: Backspace goes back to that box
      if (e.key === 'Backspace' && !e.repeat && e.target instanceof HTMLElement && (e.target.matches('[data-line-end]') || (button && fieldsOf(e.target.closest('tr')).length > 0))) { e.preventDefault(); goBack(e.target); return }
      if (!button && !isField(e.target)) return
      const el = e.target, row = lineOf(el)
      // a button in a line that is typed into; any other table's buttons keep Enter
      if (button && (!row || !fieldsOf(row).length || !lineAdder(row.closest('table')!))) return
      if (button && spacePresses(e)) return
      if (!row && !el.closest('.drawer-body, .modal-body, [data-grid-keys]')) return
      if (backspaceLeaves(e)) {
        // a chosen record is cleared; on a line the same press goes back, elsewhere the next one does
        if (el instanceof HTMLSelectElement && blankChoice(el)) { e.preventDefault(); choose(el, ''); if (row) goBack(el); return }
        const lines = row ? linesOf(row) : [], at = row ? lines.indexOf(row) : -1
        // a new line with nothing on it goes away again
        const gone = row && at > 0 && at === lines.length - 1 && fieldsOf(row)[0] === el && emptyLine(row) ? removeOf(row) : null
        e.preventDefault()
        goBack(el)
        gone?.click()
        return
      }
      if (!row) return
      if (clearsAndLeaves(e)) { e.preventDefault(); emptyBox(el as HTMLInputElement); goBack(el); return }
      const way = lineArrow(e)
      if (way) {
        e.preventDefault()
        const all = linesOf(row), to = all[all.indexOf(row) + way], cell = el.closest('td')!
        const same = fieldsOf(to?.children[Array.from(row.children).indexOf(cell)])
        goTo(same[fieldsOf(cell).indexOf(el as HTMLInputElement)] ?? same[0])
        return
      }
      const table = row.closest('table')!
      if (isRemoveKey(e)) {
        e.preventDefault()
        const rm = removeOf(row)
        if (!rm) return
        const lines = linesOf(row), at = lines.indexOf(row), body = row.parentElement!
        rm.click()
        setTimeout(() => { const left = Array.from(body.children).filter(r => fieldsOf(r).length); if (left.length) goTo(fieldsOf(left[Math.min(at, left.length - 1)])[0]); else leaveLines(table) }, 30)
        return
      }
      if (e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && e.code === 'KeyH') {
        const b = row.querySelector<HTMLButtonElement>('.ph-btn')
        // closing the history gives the cursor to its button: from there back to the box it was opened from
        if (b) { e.preventDefault(); b.addEventListener('focus', () => setTimeout(() => goTo(el), 0), { once: true }); b.click() }
        return
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyO') {
        const b = row.querySelector<HTMLElement>('.lc-item a, .lc-item button')
        if (b) { e.preventDefault(); b.click() }
        return
      }
      if (e.key !== 'Enter' || e.altKey || e.ctrlKey || e.metaKey || el instanceof HTMLTextAreaElement || el.isContentEditable) return
      const lines = linesOf(row), at = lines.indexOf(row), to = lines[at + (e.shiftKey ? -1 : 1)]
      e.preventDefault()
      if (e.repeat) return
      if (to) {
        const col = Array.from(row.children).indexOf(el.closest('td')!)
        const same = Array.from(to.children)[col]
        goTo(fieldsOf(same)[0] ?? fieldsOf(to)[0])
        return
      }
      if (e.shiftKey) return
      const add = lineAdder(table)
      if (!add || emptyLine(row)) { leaveLines(table); return }
      if (add instanceof HTMLSelectElement) { goTo(add); add.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })); return }
      addLine(table, add)
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])
  return null
}
const typedLines = (table: Element) => Array.from(table.querySelectorAll(':scope > tbody > tr')).filter(r => fieldsOf(r).length > 0)
/** Presses the table's "Add line" and puts the cursor in the line it made. */
function addLine(table: Element, add: HTMLButtonElement) {
  const had = typedLines(table).length
  add.click()
  setTimeout(() => { const now = typedLines(table); if (now.length > had) goTo(fieldsOf(now[now.length - 1])[0]) }, 30)
}
const removeOf = (row: Element) => row.querySelector<HTMLButtonElement>('.lc-remove button:not(.line-insert-btn):not([disabled])')
