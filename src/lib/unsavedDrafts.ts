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

/** A document line as the entry forms keep it (sales order, sales invoice, purchase order). */
type EntryLine = { sku?: string; qty?: number; amount?: number; disc?: number; uom?: string }
const linesKey = (ls: readonly EntryLine[]) => JSON.stringify(ls.map(l => [l.sku ?? '', Number(l.qty ?? 0), Number(l.amount ?? 0), Number(l.disc ?? 0), l.uom ?? '']))
/**
 * Round 8: a new order or invoice has unsaved entries once its lines differ from the ones it opened with (none on a blank
 * form; a quotation's or the order's own when copied or changed). Then Cancel, Back, Close and Esc ask "Discard what you
 * entered?" first, in every build; a form left as it opened closes straight away.
 */
export function linesEntered(start: readonly EntryLine[], now: readonly EntryLine[]): boolean {
  return linesKey(start) !== linesKey(now)
}

/** Round 9: the words of the "Discard what you entered?" question fit how it was opened: after Esc a second Esc discards;
 *  after Cancel, Back, Close or a click outside, the two buttons say what happens (English keys, translated with t). */
export const discardNote = (viaEsc: boolean) => viaEsc
  ? 'This entry has not been saved. Closing it now loses what you typed. Press Esc again to discard.'
  : 'This entry has not been saved. Closing it now loses what you typed. Choose Discard to close it, or Keep editing to go back to it.'
