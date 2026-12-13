/* Unsaved entries (stream J draft protection, BR-35/BR-50): a panel with something typed and not yet saved is listed here
 * while it is open, so leaving the screen by the browser's Back or Forward, the address bar, or a reload asks first
 * instead of losing what was typed. */
const open = new Set<symbol>()
/** Lists one unsaved panel; the function it returns takes it off the list (saved, discarded or closed). */
export function holdUnsaved(): () => void {
  const id = Symbol('unsaved')
  open.add(id)
  return () => { open.delete(id) }
}
export const hasUnsaved = () => open.size > 0
/** Sent when leaving the screen was stopped for an unsaved panel: the top panel asks "Discard what you entered?". */
export const LEAVE_STOPPED = 'profix:leave-stopped'
