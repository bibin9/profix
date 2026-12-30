/*
 * Rich text (client request, 30 Dec 2026: "Ya rich text box"): bold, italic, underline, a heading, lists and links in notes,
 * printed text, descriptions, emails and WhatsApp messages.
 *
 * The text is kept as plain text with light marks in it, in the columns it was always kept in: **bold**, __italic__,
 * ++underline++, "## " for a heading, "- " for a bullet, "1. " for a number and [words](https://…) for a link. So an old note
 * reads as it always did, nothing is ever stored as HTML, and a place that knows nothing of rich text still shows readable words.
 * WhatsApp has marks of its own (*bold*, _italic_, ~strike~), which the customer's phone draws: those texts are kept exactly as
 * WhatsApp takes them.
 *
 * No imports and no browser: the server reads the same file.
 */
export type RichFormat = 'doc' | 'whatsapp'
export interface RichRun { text: string; b?: boolean; i?: boolean; u?: boolean; s?: boolean; href?: string }
/** One line of the text: a paragraph, a heading, a bullet or a numbered line. */
export interface RichLine { kind: 'p' | 'h' | 'ul' | 'ol'; n?: number; runs: RichRun[] }

type Mark = 'b' | 'i' | 'u' | 's'
const DOC: [Mark, string][] = [['b', '**'], ['i', '__'], ['u', '++']]
const WA: [Mark, string][] = [['b', '*'], ['i', '_'], ['s', '~']]
/** Word joiner: has no width and is never typed. Put between two signs the person really typed, so they are not read as a mark. */
const WJ = '\u2060'
const strip = (s: string) => s.replaceAll(WJ, '')
const space = (c: string | undefined) => c === undefined || /\s/.test(c)
const wordy = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c)
const HREF = /^(https?:\/\/|mailto:|tel:)[^\s()<>"]+$/i
const LINK = /^\[((?:[^[\]]|[[\]]\u2060)+)\]\(((?:https?:\/\/|mailto:|tel:)[^\s()<>"]+)\)/i

/** A web address a link may go to, or null: only http, https, mailto and tel, never javascript or data. */
export function safeHref(raw: string): string | null {
  let v = raw.trim()
  if (!v) return null
  if (/^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/.test(v)) v = `mailto:${v}`
  else if (/^\+?[\d ()-]{7,}$/.test(v)) v = `tel:${v.replace(/[^\d+]/g, '')}`
  else if (!/^[a-z][a-z\d+.-]*:/i.test(v) || /^[^/\s:]+\.[^/\s:]+:\d+/.test(v)) v = /^[^\s/]+\.[^\s/]+/.test(v) ? `https://${v}` : ''
  v = v.replace(/[\s()<>"]/g, c => c === '(' ? '%28' : c === ')' ? '%29' : encodeURIComponent(c))
  return HREF.test(v) ? v : null
}
/** The web address that starts here in plain text, without the full stop or bracket after it. */
const bareUrl = (s: string) => /^https?:\/\/[^\s()<>"\u2060]+/i.exec(s)?.[0].replace(/[.,;:!?)\]}'*_~+]+$/, '') ?? ''

function pushRun(out: RichRun[], text: string, on: Set<Mark>, href?: string) {
  if (!text) return
  const run: RichRun = { text }
  for (const m of on) run[m] = true
  if (href) run.href = href
  const last = out.at(-1)
  if (last && last.href === run.href && (['b', 'i', 'u', 's'] as const).every(m => !!last[m] === !!run[m])) last.text += text
  else out.push(run)
}

function readRuns(line: string, format: RichFormat): RichRun[] {
  const marks = format === 'doc' ? DOC : WA, wa = format === 'whatsapp', out: RichRun[] = [], on = new Set<Mark>()
  const closes = (at: number) => at > 0 && !space(line[at - 1]) && (!wa || !wordy(line[at + 1]))
  const opens = (at: number, sign: string) => {
    const next = line[at + sign.length]
    if (space(next) || next === sign[0] || (wa && wordy(line[at - 1]))) return false
    for (let j = line.indexOf(sign, at + sign.length + 1); j > 0; j = line.indexOf(sign, j + 1)) if (closes(j)) return true
    return false
  }
  let plain = '', i = 0
  const flush = () => { pushRun(out, strip(plain), on); plain = '' }
  next: while (i < line.length) {
    const rest = line.slice(i)
    if (!wa && line[i] === '[') {
      const m = LINK.exec(rest)
      if (m) { flush(); pushRun(out, strip(m[1]!), on, m[2]!); i += m[0].length; continue }
    }
    if ((line[i] === 'h' || line[i] === 'H') && !wordy(strip(plain).at(-1) ?? (plain ? undefined : out.at(-1)?.text.at(-1)))) {
      let url = bareUrl(rest)
      for (const [m, sign] of marks) if (on.has(m) && url.includes(sign) && !wa) url = url.slice(0, url.indexOf(sign))
      if (url.length > 8) { flush(); pushRun(out, url, on, url); i += url.length; continue }
    }
    for (const [m, sign] of marks) {
      if (!line.startsWith(sign, i)) continue
      if (on.has(m) ? closes(i) : opens(i, sign)) {
        flush()
        if (on.has(m)) on.delete(m); else on.add(m)
        i += sign.length
        continue next
      }
    }
    plain += line[i]!; i++
  }
  flush()
  return out
}

const HEAD = /^## /, BULLET = /^- /, NUMBER = /^(\d{1,3})\. /
export function readRich(text: string, format: RichFormat = 'doc'): RichLine[] {
  return text.replace(/\r\n?/g, '\n').split('\n').map(line => {
    const num = NUMBER.exec(line)
    if (num) return { kind: 'ol', n: Number(num[1]), runs: readRuns(line.slice(num[0].length), format) }
    if (BULLET.test(line)) return { kind: 'ul', runs: readRuns(line.slice(2), format) }
    if (format === 'doc' && HEAD.test(line)) return { kind: 'h', runs: readRuns(line.slice(3), format) }
    return { kind: 'p', runs: readRuns(line, format) }
  })
}

interface Char { c: string; on: Set<Mark>; href?: string }
/** The letters of a line with the marks on each. A mark never starts or ends on a space, and WhatsApp marks whole words only. */
function chars(runs: RichRun[], format: RichFormat): Char[] {
  const signs = format === 'doc' ? DOC : WA, out: Char[] = []
  for (const r of runs) for (const c of strip(r.text)) {
    const on = new Set<Mark>()
    for (const [m] of signs) if (r[m]) on.add(m)
    out.push({ c, on, href: r.href })
  }
  // an address typed as it is becomes a link, as it does when it is read back
  if (format === 'doc') for (let a = 0; a < out.length; a++) {
    if (!/h/i.test(out[a]!.c) || out[a]!.href || wordy(out[a - 1]?.c)) continue
    let to = a
    while (out[to + 1] && !out[to + 1]!.href && signs.every(([m]) => out[to + 1]!.on.has(m) === out[a]!.on.has(m))) to++
    const url = bareUrl(out.slice(a, to + 1).map(x => x.c).join(''))
    if (url.length > 8) { for (let j = a; j < a + [...url].length; j++) out[j]!.href = url; a += [...url].length - 1 }
  }
  for (const [m] of signs) for (let a = 0; a < out.length; a++) {
    if (!out[a]!.on.has(m)) continue
    let from = a, to = a
    while (out[to + 1]?.on.has(m)) to++
    a = to
    while (from <= to && space(out[from]!.c)) out[from++]!.on.delete(m)
    while (to >= from && space(out[to]!.c)) out[to--]!.on.delete(m)
    if (format === 'whatsapp' && from <= to) {
      while (wordy(out[from]!.c) && wordy(out[from - 1]?.c)) out[--from]!.on.add(m)
      while (wordy(out[to]!.c) && wordy(out[to + 1]?.c)) out[++to]!.on.add(m)
      a = Math.max(a, to)
    }
  }
  return out
}

function writeRuns(runs: RichRun[], format: RichFormat): string {
  const signs = format === 'doc' ? DOC : WA, doc = format === 'doc', list = chars(runs, format)
  let out = '', on = new Set<Mark>(), literal = false
  const put = (c: string) => {
    // two signs the person typed, or one beside a mark of the same sign
    if (doc && ((c === out.at(-1) && '*_+'.includes(c)) || (c === '(' && out.at(-1) === ']'))) out += WJ
    out += c; literal = true
  }
  for (let k = 0; k < list.length;) {
    const { on: want, href } = list[k]!
    const sign = (s: string) => { if (doc && literal && out.at(-1) === s[0]) out += WJ; out += s; literal = false }
    for (const [m, s] of [...signs].reverse()) if (on.has(m) && !want.has(m)) sign(s)
    for (const [m, s] of signs) if (!on.has(m) && want.has(m)) sign(s)
    on = want
    let end = k + 1
    while (end < list.length && list[end]!.href === href && signs.every(([m]) => list[end]!.on.has(m) === want.has(m))) end++
    const words = list.slice(k, end).map(x => x.c).join('')
    const before = list[k - 1]?.c, after = list.slice(end, end + 2).map(x => x.c).join('')
    const bare = href === words && bareUrl(words) === words && !DOC.some(([, s]) => words.includes(s)) && !wordy(before) && /^(?:$|\s|[.,;:!?)](?:$|\s))/.test(after)
    if (!href || bare) {
      if (bare) { out += words; literal = true } else for (const c of words) {
        // a mark that has just opened, then the same sign typed by the person
        if (doc && !literal && '*_+'.includes(c) && out.at(-1) === c) out += WJ
        put(c)
      }
    } else if (!doc) { for (const c of href === words || href === `mailto:${words}` ? words : `${words} (${href.replace(/^(mailto|tel):/i, '')})`) put(c) }
    else { out += `[${words.replace(/[[\]]/g, x => x + WJ)}](${href})`; literal = true }
    k = end
  }
  for (const [m, s] of [...signs].reverse()) if (on.has(m)) { if (doc && literal && out.at(-1) === s[0]) out += WJ; out += s; literal = false }
  return out
}

export function writeRich(lines: RichLine[], format: RichFormat = 'doc'): string {
  const all = [...lines]
  // a bullet nobody wrote in is not kept at the end
  while (all.length > 1 && (all.at(-1)!.kind === 'ul' || all.at(-1)!.kind === 'ol') && !all.at(-1)!.runs.some(r => r.text.trim())) all.pop()
  return all.map(l => {
    if (l.kind === 'h' && format === 'whatsapp') return writeRuns(l.runs.map(r => ({ ...r, b: true })), format)
    const words = writeRuns(l.runs, format)
    if (l.kind === 'ul') return `- ${words}`
    if (l.kind === 'ol') return `${l.n ?? 1}. ${words}`
    if (l.kind === 'h') return `## ${words}`
    return format === 'doc' && (HEAD.test(words) || BULLET.test(words) || NUMBER.test(words)) ? WJ + words : words
  }).join('\n')
}

/** The same text in the other form: a message that moves from email to WhatsApp keeps its bold words and its lists. */
export const convertRich = (text: string, from: RichFormat, to: RichFormat) => from === to ? text : writeRich(readRich(text, from), to)

/** The words alone, for a list, a search, an alert, a spreadsheet or an e-invoice: no marks, "• " before a bullet. */
export function toPlain(text: string, format: RichFormat = 'doc'): string {
  if (!text) return ''
  // nearly every text has no marks at all, and lists of thousands of items are read here
  if (!/[*_+~[\u2060\r]|^- |^## /m.test(text)) return text
  return readRich(text, format).map(l => {
    const words = l.runs.map((r, i, all) => {
      const to = r.href?.replace(/^(mailto|tel):/i, '')
      return !to || to === r.text || all[i + 1]?.href === r.href ? r.text : `${r.text} (${to})`
    }).join('')
    return l.kind === 'ul' ? `• ${words}` : l.kind === 'ol' ? `${l.n}. ${words}` : words
  }).join('\n')
}
/** How a message of this channel is kept: with WhatsApp's own marks, or the app's. */
export const richFormat = (channel: string): RichFormat => channel === 'WhatsApp' ? 'whatsapp' : 'doc'
/** The words of a text that may be missing. */
export const plainOf = <T extends string | null | undefined>(text: T): T => (text ? toPlain(text) : text) as T

/** True when the text has anything to draw: a mark, a heading, a list or a link behind words. A plain address is not. */
export const isRich = (text: string | null | undefined, format: RichFormat = 'doc') => !!text && readRich(text, format)
  .some(l => l.kind !== 'p' || l.runs.some(r => r.b || r.i || r.u || r.s || (r.href && r.href !== r.text)))

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
function runHtml(r: RichRun): string {
  let h = esc(r.text)
  if (r.s) h = `<s>${h}</s>`
  if (r.u) h = `<u>${h}</u>`
  if (r.i) h = `<em>${h}</em>`
  if (r.b) h = `<strong>${h}</strong>`
  return r.href && HREF.test(r.href) ? `<a href="${esc(r.href)}">${h}</a>` : h
}
export type RichGroup = { kind: 'p' | 'h'; line: RichLine } | { kind: 'ul' | 'ol'; lines: RichLine[] }
/** The lines with the bullets that follow each other put together as one list. */
export function richGroups(lines: RichLine[]): RichGroup[] {
  const out: RichGroup[] = []
  for (const l of lines) {
    const last = out.at(-1)
    if (l.kind === 'p' || l.kind === 'h') out.push({ kind: l.kind, line: l })
    else if (last && 'lines' in last && last.kind === l.kind) last.lines.push(l)
    else out.push({ kind: l.kind, lines: [l] })
  }
  return out
}
/** For paper and email. Every word is escaped, and only the tags written here can come out. */
export function richHtml(text: string, format: RichFormat = 'doc'): string {
  const line = (l: RichLine) => l.runs.map(runHtml).join('')
  return richGroups(readRich(text, format)).map(g => 'lines' in g
    ? `<${g.kind} style="margin:2px 0;padding-inline-start:20px">${g.lines.map(l => `<li${g.kind === 'ol' ? ` value="${l.n}"` : ''}>${line(l)}</li>`).join('')}</${g.kind}>`
    : g.kind === 'h' ? `<p style="margin:6px 0 2px;font-size:1.15em"><strong>${line(g.line)}</strong></p>`
      : `<p style="margin:0">${line(g.line) || '<br>'}</p>`).join('')
}
/** One line for paper: the footer, where a list or a heading has no place. */
export const richInline = (text: string) => readRich(text).map(l => l.runs.map(runHtml).join('')).join('<br>')
/** The company's line at the foot of a page. */
export const footHtml = (text: string | undefined) => isRich(text) ? richInline(text!) : esc(text ?? '')
