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

/** Edit distance with a swap of two letters counted as one, stopping early once past `max` (21 Dec, smart search). */
export function typoDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)])
  for (let j = 0; j <= b.length; j++) d[0]![j] = j
  for (let i = 1; i <= a.length; i++) {
    let low = Infinity
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + c)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 1)
      d[i]![j] = v; if (v < low) low = v
    }
    if (low > max) return max + 1
  }
  return d[a.length]![b.length]!
}
/** A typed word (lower case) that is not in the record but is one slip away from one of its words: "cabel" for "cable",
 *  "halgoen" for "halogen". Words of 4 letters allow one slip, longer words two; numbers and codes are never guessed. */
export function wordNear(h: Hay, w: string): boolean {
  if (w.length < 4 || /\d/.test(w)) return false
  const max = w.length <= 5 ? 1 : 2
  for (const t of h.text.split(/[^\p{L}\p{N}]+/u)) if (t.length >= 3 && !/\d/.test(t) && typoDistance(w, t, max) <= max) return true
  return false
}
/** Every typed word is found, or is one slip away from a word of the record, and at least one needed the slip. */
export const allNear = (h: Hay, words: string[]) => words.length > 0 && words.every(w => wordFound(h, w) || wordNear(h, w)) && words.some(w => !wordFound(h, w))
