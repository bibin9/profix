/**
 * Round 8: a save error belongs to the form it came from. Once that form is cancelled or closed, or the user moves to
 * another screen, the error goes with it (a supplier's error stayed on screen over Customers). Messages that say
 * something worked are left to time out as before.
 */
export function withoutErrors<T extends { kind: string }>(toasts: T[]): T[] {
  return toasts.some(x => x.kind === 'err') ? toasts.filter(x => x.kind !== 'err') : toasts
}
