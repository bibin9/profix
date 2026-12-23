import { isValidElement, type ReactNode } from 'react'
import type { Col, Row } from '../components/DataTable'
import { t } from './i18n'
import { fmtAED, fmtDate, fmtQty, fmtRate } from './util'

/*
 * One search for every list (23 Dec request). What is typed is found anywhere in the row: every word, in any order, in the
 * values the row keeps and in the text the row shows (an amount with its commas, a date as 12 Dec 2026, a status in the
 * words of its chip). The row's internal ids are not searched, so a short number no longer brings up unrelated rows.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const isId = (k: string) => k === '_id' || k === 'id' || /[a-z]Id$/.test(k)
const plain = (v: unknown) => typeof v === 'string' ? v : typeof v === 'number' ? String(v) : ''

/** The words of a search box, in lower case. */
export const searchWords = (q: string): string[] => q.trim().toLowerCase().split(/\s+/).filter(Boolean)
/** Every word is somewhere in the text, in any order. */
export const hasWords = (text: string, words: string[]): boolean => { const s = text.toLowerCase(); return words.every(w => s.includes(w)) }

/** The text a cell draws: its words and the status of a chip; a button's own label is not part of the record. */
export function nodeText(n: ReactNode): string {
  if (n == null || typeof n === 'boolean') return ''
  if (typeof n === 'string' || typeof n === 'number') return String(n)
  if (Array.isArray(n)) return n.map(nodeText).join(' ')
  if (!isValidElement(n)) return ''
  const p = n.props as { children?: ReactNode; status?: unknown; className?: unknown; onClick?: unknown }
  if (p.onClick && !String(p.className ?? '').split(' ').includes('link')) return ''
  return `${plain(p.status)} ${p.status ? t(plain(p.status)) : ''} ${nodeText(p.children)}`
}

/** A value as the list writes it. Figures are also given without their commas, so 1250.00 and 1,250.00 both find it. */
function shown(c: Col, v: unknown): string {
  if (v == null || v === '') return ''
  if (c.type === 'date') return typeof v === 'string' ? fmtDate(v.slice(0, 10)) : ''
  if (typeof v !== 'number') return t(plain(v))
  const s = c.type === 'aed' ? fmtAED(v) : c.type === 'rate' ? fmtRate(v) : c.type === 'pct' ? `${(v * 100).toFixed(1)}%` : c.type === 'qty' || c.type === 'num' ? fmtQty(v) : ''
  return s.includes(',') ? `${s} ${s.replace(/,/g, '')}` : s
}

/** Does a row match what is typed? The kept values are looked at first; the shown text only when they are not enough. */
export function rowMatcher(cols: Col[], q: string): (r: Row) => boolean {
  const words = searchWords(q)
  if (!words.length) return () => true
  const val = (c: Col, r: Row): unknown => (c.value ? c.value(r) : r[c.key])
  return r => {
    const kept: string[] = []
    for (const [k, v] of Object.entries(r)) if (!isId(k)) { const s = plain(v); if (s && !UUID.test(s)) kept.push(s) }
    for (const c of cols) if (c.value) { const s = plain(val(c, r)); if (s && !UUID.test(s)) kept.push(s) }
    const text = kept.join(' \u0001 ').toLowerCase()
    const left = words.filter(w => !text.includes(w))
    if (!left.length) return true
    return hasWords(cols.map(c => `${shown(c, val(c, r))} ${c.render ? nodeText(c.render(r)) : ''}`).join(' \u0001 '), left)
  }
}
