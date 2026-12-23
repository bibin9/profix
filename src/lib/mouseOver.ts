import type { PointerEvent } from 'react'

/** Pointing with a real mouse only. After a tap an iPhone or iPad also reports a "mouse" over the spot; when that shows
 *  something new, Safari treats the tap as pointing and gives no click, so the user must tap twice (23 Dec). */
export const mouseOver = (enter: () => void, leave?: () => void) => ({
  onPointerEnter: (e: PointerEvent) => { if (e.pointerType === 'mouse') enter() },
  onPointerLeave: leave ? (e: PointerEvent) => { if (e.pointerType === 'mouse') leave() } : undefined,
})
