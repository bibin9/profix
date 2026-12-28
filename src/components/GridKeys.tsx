import { useEffect } from 'react'
import { choose } from '../lib/selectKeys'
import { backspaceLeaves, blankChoice, emptyLine, fieldsOf, goBack, goTo, isField, isRemoveKey, leaveLines, lineAdder, lineOf, linesOf, onTouch } from '../lib/gridKeys'

/** Shown with the shortcut keys in Help. */
export const LINE_KEYS: { key: string; label: string }[] = [
  { key: '↓', label: 'Open the list of the dropdown you are in. Type to search, ↑ ↓ to move, Enter to pick' },
  { key: 'Tab', label: 'Next box. On a line: description, quantity, unit, price. Shift+Tab goes back' },
  { key: 'Enter', label: 'On a line: the next line. On the last line: a new line, ready to pick its item' },
  { key: 'Backspace', label: 'In an empty box: back to the box before it, so you can clear it too' },
  { key: 'Ctrl+D', label: 'Remove the line you are on' },
  { key: 'Ctrl+Z', label: 'On the lines: undo the last change, one step at a time' },
  { key: 'Ctrl+Y', label: 'On the lines: redo what was undone (also Ctrl+Shift+Z)' },
  { key: 'Shift+Enter', label: 'The line above' },
  { key: 'Insert', label: 'Insert an item above the line you are on' },
  { key: 'Ctrl+H', label: 'Price history of the line you are on' },
  { key: 'Alt+O', label: 'Open the item of the line you are on, in a new tab' },
]

/** The keys of lib/gridKeys for every form: line tables without keys of their own, and Backspace anywhere on a form. */
export function GridKeys() {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || onTouch() || !isField(e.target)) return
      const el = e.target, row = lineOf(el)
      if (!row && !el.closest('.drawer-body, .modal-body, [data-grid-keys]')) return
      if (backspaceLeaves(e)) {
        // a chosen record is cleared first; the next Backspace goes back
        if (el instanceof HTMLSelectElement && blankChoice(el)) { e.preventDefault(); choose(el, ''); return }
        const lines = row ? linesOf(row) : [], at = row ? lines.indexOf(row) : -1
        // a new line with nothing on it goes away again
        const gone = row && at > 0 && at === lines.length - 1 && fieldsOf(row)[0] === el && emptyLine(row) ? removeOf(row) : null
        e.preventDefault()
        goBack(el)
        gone?.click()
        return
      }
      if (!row) return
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
      if (e.key !== 'Enter' || e.altKey || e.ctrlKey || e.metaKey || el instanceof HTMLTextAreaElement) return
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
      const had = lines.length
      add.click()
      setTimeout(() => { const now = linesOf(row); if (now.length > had) goTo(fieldsOf(now[now.length - 1])[0]) }, 30)
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])
  return null
}
const removeOf = (row: Element) => row.querySelector<HTMLButtonElement>('.lc-remove button:not(.line-insert-btn):not([disabled])')
