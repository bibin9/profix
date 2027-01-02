/* What the server writes about a Tally file (server/src/routes/imports.ts), in the language of the screen. The English sentence
   stays as the server wrote it; in Arabic the same sentence is filled in with the names and amounts found in it. */
import { getLang, iso } from './i18n'
import { TALLY_NOTES_AR } from './i18n-tally'

export function tallyNote(s: string): string {
  if (getLang() !== 'ar') return s
  for (const [re, ar] of TALLY_NOTES_AR) {
    const m = re.exec(s)
    if (m) return ar.replace(/\$(\d)/g, (_x, i: string) => iso(m[Number(i)] ?? ''))
  }
  return s
}
