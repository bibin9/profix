/* 2 Jan (client): the name a document is saved under says who it is for. Every saved PDF and HTML, printed page, email attachment
   and WhatsApp file takes its name from here, so they all agree. The company chooses the parts and their order in Settings,
   Print Templates; unset, a file is the document number and the party's name: "INV-0042 - Al Noor Fit-Out LLC.pdf". */
export const NAME_PARTS = ['no', 'party', 'type', 'date', 'company'] as const
export type NamePart = typeof NAME_PARTS[number]
export const PART_LABEL: Record<NamePart, string> = { no: 'Document number', party: 'Customer or supplier name', type: 'Document type', date: 'Document date', company: 'Your company name' }
export const NAME_SEPS = [' - ', '_', '-', ' '] as const
export type NameSep = typeof NAME_SEPS[number]
export interface FileNaming { parts: NamePart[]; sep: NameSep }
export const STANDARD_NAMING: FileNaming = { parts: ['no', 'party'], sep: ' - ' }

export interface NamedDoc {
  /** The document number, or the whole of what names a file without one ("Statement-C-001-2026-12-28") */
  no: string
  party?: string; type?: string
  /** As on the screen, on the page or from the data: 2026-12-28, 28/12/2026 or 28 Dec 2026 */
  date?: string
}
type Names = { name?: string; fileNaming?: FileNaming }

/** What is kept for the company, made safe: known parts once each, and the number always there, so two files never share a name. */
export function namingOf(c: Names): FileNaming {
  const n = c.fileNaming, parts = [...new Set((n?.parts ?? []).filter(p => NAME_PARTS.includes(p)))]
  if (!n || !parts.length) return STANDARD_NAMING
  return { parts: parts.includes('no') ? parts : ['no', ...parts], sep: NAME_SEPS.includes(n.sep) ? n.sep : ' - ' }
}
/** Letters no computer refuses in a file name; Arabic and accents stay. */
// eslint-disable-next-line no-control-regex
export const safeName = (s: string) => s.replace(/["\u200e\u200f\u202a-\u202e]+/g, '').replace(/(\s*)[\\/:*?<>|\u0000-\u001f]+(\s*)/g, (_, a: string, b: string) => a || b ? ' ' : '-').replace(/\s+/g, ' ').trim().replace(/^[. -]+|[. -]+$/g, '')
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
/** Year first, so files sort by date; nothing when it cannot be read. */
function sortable(date = ''): string {
  const iso = /^\d{4}-\d{2}-\d{2}/.exec(date), dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(date), words = /^(\d{1,2}) ([A-Za-z]{3})[a-z]* (\d{4})$/.exec(date)
  const two = (n: string | number) => String(n).padStart(2, '0')
  if (iso) return iso[0]
  if (dmy) return `${dmy[3]}-${two(dmy[2]!)}-${two(dmy[1]!)}`
  const m = words ? MONTHS.indexOf(words[2]!.toLowerCase()) + 1 : 0
  return m ? `${words![3]}-${two(m)}-${two(words![1]!)}` : ''
}
/** A long name is cut between words where it can be. */
const cut = (s: string, max: number) => { const a = [...s]; if (a.length <= max) return s; const x = a.slice(0, max).join(''), at = x.lastIndexOf(' '); return safeName(at > max * 0.6 ? x.slice(0, at) : x) }

/** The file name without its ending. Email and WhatsApp take at most 120 letters, ending included. */
export function docFile(c: Names, d: NamedDoc): string {
  const { parts, sep } = namingOf(c)
  const word: Record<NamePart, string> = {
    no: cut(safeName(d.no), 60) || 'Document',
    // "M/s" is how a company is addressed on paper, not part of its name
    party: cut(safeName((d.party ?? '').replace(/^\s*m\/s\.?\s+/i, '')), 60),
    type: cut(safeName((d.type ?? '').replace(/\b[a-z]/g, x => x.toUpperCase())), 40),
    date: sortable(d.date),
    company: cut(safeName(c.name ?? ''), 40),
  }
  let out = ''
  // the number has its room kept, wherever it stands
  let room = 112 - word.no.length - sep.length
  for (const p of parts) {
    let w = word[p]
    if (p !== 'no') { w = w.length + sep.length > room ? cut(w, Math.max(0, room - sep.length)) : w; room -= w ? w.length + sep.length : 0 }
    if (sep !== ' - ' && sep !== ' ') w = w.replace(/ /g, sep)
    if (w) out += (out ? sep : '') + w
  }
  return out
}
