/**
 * Keyboard and closing rules of the top menus (Masters, Transactions and the rest; round 8): a menu closes as soon as an item
 * is picked, when the screen changes, on Escape, on a click or tap outside it and when the keyboard moves out of it. Inside
 * an open menu the arrows walk its items; Left and Right move to the menu beside it (mirrored in Arabic), Enter opens the
 * item under the keyboard (a button's own behaviour).
 */
export type MenuEvent =
  | { kind: 'key'; key: string }
  | { kind: 'pointer'; inside: boolean; opener?: boolean }
  | { kind: 'focus'; inside: boolean }
  | { kind: 'route'; changed: boolean }
  | { kind: 'pick' }

/** Whether this event closes an open menu. */
export function closesMenu(e: MenuEvent): boolean {
  switch (e.kind) {
    case 'key': return e.key === 'Escape'
    // a button elsewhere that opens this same menu (the header's Settings) toggles it itself
    case 'pointer': return !e.inside && !e.opener
    case 'focus': return !e.inside
    case 'route': return e.changed
    case 'pick': return true
  }
}

/** The item the arrows move to inside an open menu: Down and Up wrap round, Home and End jump to the ends. null: not a key
 *  that moves (the menu leaves it to the browser). i is the item that has the keyboard now, -1 when none. */
export function menuItemStep(key: string, i: number, n: number): number | null {
  if (n <= 0) return null
  switch (key) {
    case 'ArrowDown': return (i + 1) % n
    case 'ArrowUp': return i <= 0 ? n - 1 : i - 1
    case 'Home': return 0
    case 'End': return n - 1
    default: return null
  }
}

/** The menu beside this one for Left and Right, wrapping round; in Arabic (right to left) Left goes to the next menu. */
export function menuBarStep(key: string, i: number, n: number, rtl = false): number | null {
  if (n <= 0 || (key !== 'ArrowLeft' && key !== 'ArrowRight')) return null
  const forward = (key === 'ArrowRight') !== rtl
  return forward ? (i + 1) % n : (i <= 0 ? n - 1 : i - 1)
}
