import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

/* 17 Dec: "Ledger entries and system information" (client feedback 16 Dec, 7.1) must be on every saved document, not only
   on the ones checked by hand. The invoice and the landed cost were missing their ledger entries and the goods receipt its
   system information, because the check went through a sample. This reads the app's own list of document panels
   (drawers/Drawers.tsx), so a document added later without the section fails here. */
// OlderDoc only reads an older document first; the panel is the one inside it
const drawers = readFileSync('src/drawers/Drawers.tsx', 'utf8').replace(/<OlderDoc [^>]*>(<\w+ [^>]*>)<\/OlderDoc>/g, '$1')
const sources = ['src/drawers', 'src/pages'].flatMap(d => readdirSync(d).filter(f => f.endsWith('.tsx')).map(f => readFileSync(`${d}/${f}`, 'utf8')))
function body(component: string) {
  for (const s of sources) {
    const at = s.search(new RegExp(`export function ${component}\\(`))
    if (at >= 0) return s.slice(at, s.indexOf('\n}\n', at))
  }
  return undefined
}
/** panels that are not a saved document: entry forms, lists, masters, profiles and CRM records */
const NOT_A_DOCUMENT = new Set(['item', 'item-ledgers', 'family-extend', 'deal', 'lead', 'ticket', 'bom', 'project', 'service', 'party', 'profile', 'account', 'group', 'grni', 'vat-box', 'stock-figure',
  'supplier-pay', 'employee', 'payslip', 'order-advance', 'ret-direct', 'doc-pick', 'rfq-ask', 'rfq-suppliers', 'lead-import', 'lead-merge', 'customer-merge'])
/** documents that post to the books: their ledger entries must show */
const POSTS = ['transfer', 'grn', 'prn', 'ste', 'lcv', 'pdc', 'wo', 'claim', 'srn', 'invoice', 'bill', 'payment', 'journal', 'opening', 'asset', 'so', 'po', 'payroll']
const views = [...drawers.matchAll(/case '([^']+)':\s*return (?:d\.draftOf \? <DraftLoader .*?<\/DraftLoader> : )?(?:SERVER \? <(\w+)[^:]*: )?<(\w+)/g)]
  .filter(m => !/(-new|-edit|-multi)$/.test(m[1]!) && !NOT_A_DOCUMENT.has(m[1]!))

test('every saved document panel ends with the one section holding its system information', () => {
  assert.ok(views.length >= 20, `only ${views.length} document panels found`)
  for (const m of views) for (const c of [m[2], m[3]].filter(Boolean) as string[]) {
    const b = body(c)
    assert.ok(b, `${m[1]}: ${c} not found`)
    assert.match(b, /<RecordDetails/, `${m[1]} (${c}) has no "Ledger entries and system information" section`)
    assert.match(b, /<History /, `${m[1]} (${c}) shows no system information (History)`)
  }
})

test('every document that posts to the books shows its ledger entries', () => {
  for (const kind of POSTS) {
    const m = views.find(v => v[1] === kind)
    assert.ok(m, `${kind} panel not found`)
    const b = body(m[3]!)!
    assert.match(b, /Postings /, `${kind} (${m[3]}) shows no ledger entries`)
  }
})
