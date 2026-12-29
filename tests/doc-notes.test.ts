import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { atWord, focusNotes, noteParts, openNoted, takeNotesFocus, toldIn } from '../src/lib/docNotes'
import type { Data } from '../src/lib/types'

/* 28 Dec 2026 (client): notes under every document and master, in the same place on each. The list of panels is read from the
   app, so a document added later without its Notes fails here. */
const drawers = readFileSync('src/drawers/Drawers.tsx', 'utf8').replace(/<OlderDoc [^>]*>(<\w+ [^>]*>)<\/OlderDoc>/g, '$1')
const sources = ['src/drawers', 'src/pages'].flatMap(d => readdirSync(d).filter(f => f.endsWith('.tsx')).map(f => ({ f, s: readFileSync(`${d}/${f}`, 'utf8') })))
/** opening stock has no document people come back to; work orders are of the demo only */
const WITHOUT = new Set(['OpeningView', 'WOView'])

test('every section with the history of a document has Notes right above it', () => {
  let n = 0
  for (const { f, s } of sources) for (const m of s.matchAll(/<RecordDetails/g)) {
    const inside = [...s.slice(0, m.index).matchAll(/export function (\w+)/g)].pop()![1]!
    if (WITHOUT.has(inside)) continue
    n++
    assert.match(s.slice(Math.max(0, m.index - 330), m.index), /<DocNotes /, `${f}: ${inside} has no Notes above its history`)
  }
  assert.ok(n >= 24, `only ${n} found`)
})

test('customer, supplier and item have Notes, and so do the documents that are rows of a list', () => {
  const has = (f: string, re: RegExp) => assert.match(sources.find(x => x.f === f)!.s, re, f)
  has('Profile.tsx', /<DocNotes kind=\{side\}/); has('Docs.tsx', /<DocNotes kind="item"/)
  has('ServerProcurement.tsx', /<NotesButton kind="letter_of_credit"/); has('PartySections.tsx', /<NotesButton kind="contra"/)
})

test('the bell opens every kind of document the server takes notes on, in a panel the app has', () => {
  const server = readFileSync('server/src/routes/docnotes.ts', 'utf8'), history = readFileSync('server/src/routes/history.ts', 'utf8')
  const docs = [...history.slice(history.indexOf('export const DOCS'), history.indexOf('export type HistoryKind')).matchAll(/^ {2}(\w+): \{ table/gm)].map(m => m[1]!).filter(k => !['deal', 'lead', 'activity', 'ticket'].includes(k))
  const other = [...server.slice(server.indexOf('const OTHER'), server.indexOf('type OtherKind')).matchAll(/^ {2}(\w+): \{ table/gm)].map(m => m[1]!)
  assert.ok(docs.length > 18 && other.length >= 9)
  const paid = [...server.slice(server.indexOf('const COMMISSION'), server.indexOf('type CommissionKind')).matchAll(/^ {2}(\w+): async/gm)].map(m => m[1]!)
  assert.equal(paid.length, 3)
  for (const k of [...docs, ...other, ...paid]) {
    const to = openNoted({ contras: [{ id: 'x', customerId: 'c1' }] } as unknown as Data, k, 'x')
    assert.ok(to, k)
    if ('drawer' in to) assert.ok(drawers.includes(`case '${to.drawer.kind}':`), `${k} → ${to.drawer.kind}`)
  }
  focusNotes('item', 'A')
  assert.deepEqual([takeNotesFocus('item', 'B'), takeNotesFocus('item', 'A'), takeNotesFocus('item', 'A')], [false, true, false])
})

test('@ finds the name being typed, and only the people named are told', () => {
  assert.equal(atWord('Hello @Ai', 9), 'Ai')
  assert.equal(atWord('Hello @Aisha Ka', 15), 'Aisha Ka')
  assert.equal(atWord('@', 1), '')
  assert.equal(atWord('@Aisha Karim please', 19), null)
  assert.equal(atWord('mail to ali@shop.ae', 19), null)
  assert.equal(atWord('no name', 7), null)
  const people = [{ id: '1', name: 'Ali' }, { id: '2', name: 'Ali Hassan' }, { id: '3', name: 'Mariam (HR)' }]
  assert.deepEqual(toldIn('@Ali Hassan please, and @Mariam (HR)', people), ['2', '3'])
  assert.deepEqual(toldIn('@Alison is a customer. Ali knows.', people), [])
  assert.deepEqual(noteParts('Ask @Ali now', ['Ali']), [{ text: 'Ask ' }, { text: '@Ali', at: true }, { text: ' now' }])
})
