/* The calculation day and the payment day of a commission policy (31 Dec): which date a day of the month falls on. Used by the server's
   calculation and by the policy form, so both show the same date. */
const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10)
/** A month too short for the day uses its last day. */
const inMonth = (y: number, m: number, day: number) => { const last = iso(y, m + 1, 0); return Number(last.slice(8)) < day ? last : iso(y, m, day) }
const at = (date: string) => [Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1] as const

/** The first time a day of the month comes after a date. */
export function nextDay(after: string, day: number) { const [y, m] = at(after), here = inMonth(y, m, day); return here > after ? here : inMonth(y, m + 1, day) }
/** The last time a day of the month came, up to and on a date. */
export function lastDay(upTo: string, day: number) { const [y, m] = at(upTo), here = inMonth(y, m, day); return here <= upTo ? here : inMonth(y, m - 1, day) }
/** The payment day on or after the day it was worked out on. */
export const paidOn = (calc: string, day: number) => (lastDay(calc, day) === calc ? calc : nextDay(calc, day))
