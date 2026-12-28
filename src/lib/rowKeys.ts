/** A row that listens to the keyboard (arrows move, Space ticks, a letter starts a search) also hears the keys pressed in the
 *  boxes and buttons inside it. True when the key belongs to that box or button, so the row must leave it alone:
 *  - a box to type in: every key but the up and down arrows, which move between the rows
 *  - a dropdown: every key
 *  - a button or link: Enter and Space, which press it
 *  A tick box is part of the row itself. */
export function keyIsForControl(target: EventTarget | null, key: string): boolean {
  const el = target as { tagName?: string; type?: string; isContentEditable?: boolean } | null
  const tag = el?.tagName?.toUpperCase()
  if (tag === 'SELECT') return true
  if (tag === 'BUTTON' || tag === 'A') return key === 'Enter' || key === ' '
  if (tag === 'TEXTAREA' || el?.isContentEditable) return true
  if (tag === 'INPUT') return el?.type !== 'checkbox' && el?.type !== 'radio' && key !== 'ArrowUp' && key !== 'ArrowDown'
  return false
}
