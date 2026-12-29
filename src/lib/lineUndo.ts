import { useEffect, useRef, type RefObject } from 'react'
import { fieldsOf, goTo, isField, letterOf, linesOf } from './gridKeys'
import { topLayer } from './dialogLayer'

/* 28 Dec (client: "Undo keyboard? And redo keyboard"): Ctrl+Z takes back the last change to the lines of a form, whatever made it
   (typing, picking, removing, a paste, the mouse), and Ctrl+Y or Ctrl+Shift+Z puts it back. Everything typed in one box is one
   step. Outside the lines, and when there is nothing left to take back, the keys are the box's own. */

/** The versions of the lines before and after the one shown. Kept apart from React so it can be tested by itself. */
export class LineHistory<T> {
  private back: T[][] = []
  private ahead: T[][] = []
  private step: string | null = null
  /** `step` names the box typed in: more typing in the same one belongs to the same step. Null is always a step of its own. */
  record(was: T[], step: string | null) {
    if (step === null || step !== this.step) { this.back.push(was); if (this.back.length > 100) this.back.shift() }
    this.step = step; this.ahead = []
  }
  /** The box was left: typing in it again is a new step. */
  close() { this.step = null }
  clear() { this.back = []; this.ahead = []; this.step = null }
  undo(now: T[]): T[] | undefined { const to = this.back.pop(); if (to) { this.ahead.push(now); this.step = null } return to }
  redo(now: T[]): T[] | undefined { const to = this.ahead.pop(); if (to) { this.back.push(now); this.step = null } return to }
}

export const undoKey = (e: { key: string; code?: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }): 'undo' | 'redo' | null => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null
  const k = letterOf(e)
  return k === 'z' ? (e.shiftKey ? 'redo' : 'undo') : k === 'y' && !e.shiftKey ? 'redo' : null
}
/** The first line that is not the same in both. */
export const firstChange = (a: unknown[], b: unknown[]) => { let i = 0; while (i < a.length && i < b.length && (a[i] === b[i] || JSON.stringify(a[i]) === JSON.stringify(b[i]))) i++; return i }

/** Undo and redo for one table of lines. `box` holds the table (and what adds to it); `empty` takes the cursor when no line is left.
 *  Returns the history, for a form to clear when it changes the lines by itself (another customer's prices). */
export function useLineUndo<T>(lines: T[], set: (to: T[]) => void, box: RefObject<HTMLElement | null>, opts: { empty?: () => void; after?: () => void } = {}): RefObject<LineHistory<T>> {
  const history = useRef(new LineHistory<T>()), shown = useRef(lines), jumping = useRef(false), latest = useRef({ set, opts })
  useEffect(() => {
    latest.current = { set, opts }
    const was = shown.current
    if (was === lines) return
    shown.current = lines
    if (jumping.current) { jumping.current = false; return }
    if (was.length === lines.length && firstChange(was, lines) === lines.length) return
    const a = document.activeElement
    // typing is one step for each box; anything else (a pick, a removed line) is a step of its own
    const typing = was.length === lines.length && isField(a) && !(a instanceof HTMLSelectElement) && (!!box.current?.contains(a) || !!a.closest('.batch-panel'))
    history.current.record(was, typing ? `${firstChange(was, lines)}:${a.getAttribute('data-testid') ?? a.getAttribute('aria-label') ?? ''}` : null)
  })
  useEffect(() => {
    const left = (e: FocusEvent) => { if (box.current?.contains(e.target as Node)) history.current.close() }
    const h = (e: KeyboardEvent) => {
      const way = undoKey(e), b = box.current, el = e.target as HTMLElement
      if (!way || e.defaultPrevented || !b || b.getClientRects().length === 0) return
      // from the lines, or from nowhere (the box that had the cursor went with its line) when their form is the one in front
      const nowhere = el === document.body && (!topLayer() || !!topLayer()!.contains(b))
      if (!b.contains(el) && !nowhere) return
      const now = shown.current, to = history.current[way](now)
      if (!to) return
      e.preventDefault()
      const at = firstChange(now, to), same = now.length === to.length, had = isField(el) ? el : null, cell = had?.closest('td'), row = had?.closest('tr')
      const col = cell && row ? Array.from(row.children).indexOf(cell) : -1
      had?.blur() // a box shows its value again once it is left
      jumping.current = true
      latest.current.set(to); latest.current.opts.after?.()
      setTimeout(() => {
        const any = Array.from(b.querySelectorAll('tbody tr')).find((r): r is HTMLTableRowElement => fieldsOf(r).length > 0), rows = any ? linesOf(any).filter(r => !r.classList.contains('line-new')) : []
        const r = rows[Math.min(at, rows.length - 1)]
        if (!r) { latest.current.opts.empty?.(); return }
        goTo((same && col >= 0 ? fieldsOf(r.children[col])[0] : undefined) ?? fieldsOf(r)[0])
      }, 0)
    }
    window.addEventListener('focusout', left)
    window.addEventListener('keydown', h)
    return () => { window.removeEventListener('focusout', left); window.removeEventListener('keydown', h) }
  }, [box])
  return history
}
