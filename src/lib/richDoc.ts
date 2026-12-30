/* What the rich text box edits (a ProseMirror document) to and from the lines of lib/richText. */
import type { RichLine, RichRun } from './richText'

export interface DocNode { type: string; text?: string; attrs?: Record<string, unknown>; marks?: { type: string; attrs?: Record<string, unknown> }[]; content?: DocNode[] }

const NAMES = { b: 'bold', i: 'italic', u: 'underline', s: 'strike' } as const
const MARKS = Object.entries(NAMES) as [keyof typeof NAMES, string][]

const inline = (runs: RichRun[]): DocNode[] => runs.filter(r => r.text).map(r => {
  const marks: NonNullable<DocNode['marks']> = MARKS.filter(([k]) => r[k]).map(([, type]) => ({ type }))
  if (r.href) marks.push({ type: 'link', attrs: { href: r.href } })
  return { type: 'text', text: r.text, ...(marks.length ? { marks } : {}) }
})
const para = (runs: RichRun[]): DocNode => { const content = inline(runs); return { type: 'paragraph', ...(content.length ? { content } : {}) } }

export function toDoc(lines: RichLine[], links = true): DocNode {
  const content: DocNode[] = []
  let next = 0
  for (const l of lines) {
    const runs = links ? l.runs : l.runs.map(r => ({ ...r, href: undefined })), last = content.at(-1)
    if (l.kind === 'ul') {
      const li = { type: 'listItem', content: [para(runs)] }
      if (last?.type === 'bulletList') last.content!.push(li); else content.push({ type: 'bulletList', content: [li] })
    } else if (l.kind === 'ol') {
      const li = { type: 'listItem', content: [para(runs)] }
      // numbers typed out of order stay as they were typed: the list starts again there
      if (last?.type === 'orderedList' && l.n === next) last.content!.push(li); else content.push({ type: 'orderedList', attrs: { start: l.n ?? 1 }, content: [li] })
      next = (l.n ?? 1) + 1
    } else if (l.kind === 'h') { const c = inline(runs); content.push({ type: 'heading', attrs: { level: 2 }, ...(c.length ? { content: c } : {}) }) }
    else content.push(para(runs))
  }
  return { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] }
}

/** The runs of a block; a line break inside it starts a new row. */
function rows(node: DocNode): RichRun[][] {
  const out: RichRun[][] = [[]]
  for (const n of node.content ?? []) {
    if (n.type === 'hardBreak') { out.push([]); continue }
    if (!n.text) continue
    const words = n.text.replaceAll('\u00a0', ' '), run: RichRun = { text: words }
    for (const m of n.marks ?? []) {
      const k = MARKS.find(([, name]) => name === m.type)?.[0]
      if (k) run[k] = true
      else if (m.type === 'link' && typeof m.attrs?.href === 'string') run.href = m.attrs.href
    }
    words.split('\n').forEach((text, i) => { if (i) out.push([]); if (text) out.at(-1)!.push({ ...run, text }) })
  }
  return out
}
export function fromDoc(doc: DocNode): RichLine[] {
  const out: RichLine[] = []
  for (const n of doc.content ?? []) {
    if (n.type === 'bulletList' || n.type === 'orderedList') {
      let no = Number(n.attrs?.start ?? 1) || 1
      for (const li of n.content ?? []) {
        const all = (li.content ?? []).flatMap(rows)
        const runs = all.reduce<RichRun[]>((a, r) => a.length && r.length ? [...a, { text: ' ' }, ...r] : [...a, ...r], [])
        out.push(n.type === 'bulletList' ? { kind: 'ul', runs } : { kind: 'ol', n: no++, runs })
      }
    } else for (const runs of rows(n)) out.push({ kind: n.type === 'heading' ? 'h' : 'p', runs })
  }
  return out
}
