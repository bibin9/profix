/** BR-51: finds every field label in the screens' source, so the field-help registry can be checked against it and the
 *  coverage inventory written (scripts/field-help-inventory.ts, tests/field-help.test.ts). Reads the source as text. */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

export interface FoundField {
  file: string; line: number; kind: 'field' | 'label' | 'grid'; raw: string; labels: string[]; dynamic: boolean
  /** the registry id given in the source (helpId="..." or <FieldLabel id="...">), used instead of the name */
  helpId?: string
  /** the help is written in the source itself (help={...}): a field the users define, such as a category attribute */
  ownHelp?: boolean
}

const walk = (dir: string): string[] => readdirSync(dir).flatMap(n => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : /\.tsx$/.test(n) ? [p] : [] })

/** The text of a {...} expression starting at `i` (the `{`), braces balanced, strings skipped. */
function braced(src: string, i: number): string {
  let depth = 0, q = ''
  for (let j = i; j < src.length; j++) {
    const c = src[j]
    if (q) { if (c === '\\') { j++; continue } if (c === q) q = ''; else if (q === '`' && c === '$' && src[j + 1] === '{') { depth++; j++ } continue }
    if (c === '"' || c === "'" || c === '`') { q = c; continue }
    if (c === '{') depth++
    else if (c === '}') { depth--; if (depth === 0) return src.slice(i + 1, j) }
  }
  return src.slice(i + 1)
}
/** Where the JSX tag starting at `i` ends: the first `>` outside braces and strings. */
function tagEnd(src: string, i: number): number {
  let depth = 0, q = ''
  for (let j = i; j < src.length; j++) {
    const c = src[j]
    if (q) { if (c === '\\') { j++; continue } if (c === q) q = ''; continue }
    if (depth > 0 && (c === "'" || c === '`')) { q = c; continue }
    if (c === '"') { q = c; continue }
    if (c === '{') depth++
    else if (c === '}') depth--
    else if (c === '>' && depth === 0) return j
  }
  return src.length
}
/** The literal words a label expression can show: each string literal, and a template literal up to its first value. */
export function literalsOf(expr: string): string[] {
  const out: string[] = []
  for (const m of expr.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`([^`]*)`/g)) {
    const s = (m[1] ?? m[2] ?? m[3] ?? '').replace(/\\'/g, "'")
    const lit = m[3] !== undefined ? s.split('${')[0] : s
    // words only: a class name, an id or a value compared against is not a label
    if (/[A-Za-z]{2}/.test(lit) && /^[A-Z]/.test(lit.trim()) && !/^[a-z_]+$/.test(lit)) out.push(lit.trim())
  }
  return out
}

export function scanFields(root = 'src'): FoundField[] {
  const out: FoundField[] = []
  for (const file of walk(root)) {
    const src = readFileSync(file, 'utf8'), rel = relative('.', file)
    const lineOf = (i: number) => src.slice(0, i).split('\n').length
    for (const m of src.matchAll(/<Field\b/g)) {
      const at = m.index!
      const end = tagEnd(src, at)
      const head = src.slice(at, Math.min(src.length, at + 4000))
      const lm = /\slabel=("([^"]*)"|\{)/.exec(head)
      if (!lm || lm.index > end - at) continue
      const tag = src.slice(at, tagEnd(src, at))
      const helpId = /\shelpId="([^"]+)"/.exec(tag)?.[1], ownHelp = /\shelp=[{"]/.test(tag) && !/\shelp=\{false\}/.test(tag)
      if (lm[2] !== undefined) out.push({ file: rel, line: lineOf(at), kind: 'field', raw: lm[2], labels: [lm[2]], dynamic: false, helpId, ownHelp })
      else {
        const e = braced(head, lm.index + lm[0].length - 1)
        let lits = literalsOf(e)
        // label={label} from a list just above, such as [['division', 'Division', 'division'], ...].map(([k, label]) =>
        if (!lits.length) lits = [...src.slice(Math.max(0, at - 900), at).matchAll(/\[\s*'[A-Za-z]+',\s*'([A-Z][^']+)'/g)].map(x => x[1])
        out.push({ file: rel, line: lineOf(at), kind: 'field', raw: `{${e}}`, labels: lits, dynamic: !/^\s*['"`][^`$]*['"`]\s*$/.test(e), helpId, ownHelp })
      }
    }
    for (const m of src.matchAll(/<FieldLabel\b[^>]*\btext=("([^"]*)"|\{)/g)) {
      const at = m.index!
      const tag = src.slice(at, tagEnd(src, at))
      const helpId = /\bid="([^"]+)"/.exec(tag)?.[1], ownHelp = /\shelp=[{"]/.test(tag)
      if (m[2] !== undefined) out.push({ file: rel, line: lineOf(at), kind: 'label', raw: m[2], labels: [m[2]], dynamic: false, helpId, ownHelp })
      else { const e = braced(src, at + m[0].length - 1); out.push({ file: rel, line: lineOf(at), kind: 'label', raw: `{${e}}`, labels: literalsOf(e), dynamic: true, ownHelp }) }
    }
    for (const m of src.matchAll(/className="field-label">(?:\{tx?\(')?([A-Z][^<{]*?)(?:'\)\})?</g)) out.push({ file: rel, line: lineOf(m.index!), kind: 'label', raw: m[1], labels: [m[1].trim()], dynamic: false })
    // a hand-placed ? with its own id: <FieldHelp label="Brand colour" hkey="brand-colour" ...
    for (const m of src.matchAll(/<FieldHelp label=(?:"([^"]+)"|\{t\('([^']+)'\)\}) hkey="([^"]+)"/g)) { const l = m[1] ?? m[2]; out.push({ file: rel, line: lineOf(m.index!), kind: 'label', raw: l, labels: [l], dynamic: false, helpId: m[3] }) }
    // a label handed to a helper or a wrapper that draws the Field: txt('tin', 'TIN', ...), num('fines', 'Fines', ...), <WhSelect label="Deliver to" />
    for (const m of src.matchAll(/\b(txt|num|text)\('[A-Za-z]+',\s*'([^']+)'/g)) out.push({ file: rel, line: lineOf(m.index!), kind: 'field', raw: m[2], labels: [m[2]], dynamic: false, ownHelp: m[1] === 'text' })
    for (const m of src.matchAll(/<WhSelect\b[^>]*\blabel="([^"]+)"/g)) out.push({ file: rel, line: lineOf(m.index!), kind: 'field', raw: m[1], labels: [m[1]], dynamic: false })
    // a document drawn as paper (the sales order): the names in its header, <dt>Ship from</dt> and <span className="paper-lbl">Bill to</span>
    if (src.includes('className="paper"')) {
      for (const m of src.matchAll(/<dt>(?:\{tx\(')?([A-Z][^<{]*?)(?:'\)\})?<\/dt>/g)) out.push({ file: rel, line: lineOf(m.index!), kind: 'label', raw: m[1], labels: [m[1]], dynamic: false })
      for (const m of src.matchAll(/className="paper-lbl">(?:\{tx\(')?([A-Z][^<{]*?)(?:'\)\})?</g)) out.push({ file: rel, line: lineOf(m.index!), kind: 'label', raw: m[1], labels: [m[1]], dynamic: false })
    }
    // the opening stock boxes of a new item are named by what a screen reader says: aria-label={tf('Opening expiry {n}', { n: i + 1 })}, or the label handed to <PackQty>
    for (const m of src.matchAll(/\b(?:aria-)?label=\{tf\('(Opening [a-z ]+?) \{n\}'/g)) out.push({ file: rel, line: lineOf(m.index!), kind: 'grid', raw: m[1], labels: [m[1]], dynamic: false })
    // splitting an opening quantity across stores: aria-label={`Quantity at ${w.name}`}
    for (const m of src.matchAll(/aria-label=\{`(Quantity at) \$\{/g)) out.push({ file: rel, line: lineOf(m.index!), kind: 'grid', raw: m[1], labels: [m[1]], dynamic: false })
    // the line grids of documents: column headings written as <th>{tr('Quantity')}</th> (or tGoods, round 8: a goods "Receipt")
    for (const m of src.matchAll(/<th[^>]*>\{(?:t[rx]?|tGoods)\('([^']+)'\)\}/g)) out.push({ file: rel, line: lineOf(m.index!), kind: 'grid', raw: m[1], labels: [m[1]], dynamic: false })
  }
  // the fields a server rule can ask for on approval (lib/process FIELD_LABEL) and the tax number of each country pack
  for (const [file, re] of [['src/lib/process.ts', /\{ label: '([^']+)', type:/g], ['src/lib/country.ts', /idLabel: '([^']+)'/g]] as const) {
    const src = readFileSync(join(root, '..', file), 'utf8')
    for (const m of src.matchAll(re)) out.push({ file, line: src.slice(0, m.index).split('\n').length, kind: 'field', raw: m[1], labels: [m[1]], dynamic: false })
  }
  return out
}

/** The registry key a label is looked up by: its words without the unit or currency in brackets, the required star or
 *  "(optional)", in lower case with dashes, e.g. "Rate (AED)" → "rate", "Expected on (optional)" → "expected-on". */

