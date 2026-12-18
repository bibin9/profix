/*
 * Search any way it is typed (client question, 18 Dec: "deli blue pen .7": users should search the way they think).
 *
 * Every word typed must still be found in the record, in any order, as before. A word now also counts as found when:
 *  - it is there once spaces, dots and dashes are taken out of both sides: "ballpen" finds "Ball Pen", "07" finds "0.7",
 *    "a4" finds "A-4";
 *  - it is a plural of a word that is there: "pens" finds "pen", "boxes" finds "box", "batteries" finds "battery";
 *  - it is a number with a unit and the number is there: "0.7mm" finds an item whose point is "0.7", "80gsm" finds "80".
 * Nothing that was found before is lost: these only widen the match.
 */

/** Digits with a decimal point or comma only. */
const NUMBER = /^[\d.,]+$/

/** Letters and digits only: spaces, dots, dashes and other marks taken out. */
export const compact = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, '')

const UNIT = /^(\d+(?:[.,]\d+)?)(mm|cm|m|ml|ltr|lt|l|kg|gm|g|gsm|mg|w|kw|v|a|mah|in|inch|ft|pcs|pc)$/

/** The other spellings a typed word may be found by (lower case in, lower case out), the word itself first. */
export function wordForms(w: string): string[] {
  const out = [w]
  const add = (x: string) => { if (x && !out.includes(x)) out.push(x) }
  if (/\p{L}{3,}$/u.test(w)) {
    if (w.endsWith('ies') && w.length > 4) add(w.slice(0, -3) + 'y')
    if (/(ses|xes|zes|ches|shes)$/.test(w)) add(w.slice(0, -2))
    if (w.endsWith('s') && !w.endsWith('ss')) add(w.slice(0, -1))
  }
  const u = UNIT.exec(w)
  if (u) add(u[1]!.replace(',', '.'))
  return out
}

/** A record's text made ready for searching: as it is (lower case), and with spaces and marks taken out. */
export interface Hay { text: string; flat: string }
export const hayOf = (text: string): Hay => { const t = text.toLowerCase(); return { text: t, flat: compact(t) } }

/** Whether one typed word (lower case) is found in the record's text. */
export function wordFound(h: Hay, w: string): boolean {
  for (const f of wordForms(w)) {
    if (h.text.includes(f)) return true
    const c = compact(f)
    // a single letter or digit left once marks are taken out (".7") is only looked for as typed, above; so is a number
    // with a decimal point ("0.7" must not find the "07" in a code such as DL0716)
    if (c.length > 1 && !NUMBER.test(f) && h.flat.includes(c)) return true
  }
  return false
}
/** Every typed word is found, in any order. */
export const allFound = (h: Hay, words: string[]) => words.every(w => wordFound(h, w))
