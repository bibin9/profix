/**
 * Round 8: the button that was pressed shows a small spinner and "Saving…" while the server works on it, instead of only
 * going grey. The rest of the main buttons still wait (greyed), as before.
 */

/** The words on the pressed button while it waits: "Saving…" for a save (Save, Create, Add, Update, Confirm, Post, and
 *  round 9: Issue, as in Issue purchase order),
 *  "Deleting…" for a delete, else "Working…". */
export function busyLabel(text: string | undefined | null): string {
  const s = (text ?? '').trim().toLowerCase()
  if (/^(delete|remove)\b/.test(s)) return 'Deleting…'
  if (!s || /^(save|create|add|update|confirm|post|submit|record|apply|issue)\b/.test(s) || /\bsave\b/.test(s)) return 'Saving…'
  return 'Working…'
}

/** Which button was pressed last: each button has its own token; the spinner shows only on the pressed one. */
let pressedToken: object | null = null
export const markPressed = (token: object) => { pressedToken = token }
export const isPressed = (token: object) => pressedToken === token
/** The press is over (the save finished): no button keeps its spinner for the next one. */
export const clearPressed = (token?: object) => { if (!token || pressedToken === token) pressedToken = null }
