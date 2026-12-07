import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MODULES } from '../src/lib/store'
import { masterById } from '../src/lib/masters'
import { SCREEN_HELP } from '../src/lib/help/screens'
import { WORKFLOWS } from '../src/lib/help/workflows'
import { GLOSSARY } from '../src/lib/help/basics'

// master screens are listed again under Masters, but their help stays with their own module
const keys = MODULES.flatMap(m => m.pages.filter(p => m.id !== 'masters' || !masterById(p.id)).map(p => `${m.id}:${p.id}`))
// Transactions has a help page for the hub and one for each group
test('every screen has help', () => {
  const missing = keys.filter(k => !SCREEN_HELP[k])
  assert.deepEqual(missing, [])
})
test('help points only at real screens, workflows and glossary terms', () => {
  for (const w of WORKFLOWS) for (const s of w.steps) assert.ok(keys.includes(s.screen), `${w.id} → ${s.screen}`)
  const ids = new Set(WORKFLOWS.map(w => w.id)), terms = new Set(GLOSSARY.map(g => g.term))
  for (const [k, h] of Object.entries(SCREEN_HELP)) {
    assert.ok(keys.includes(k), `stale help ${k}`)
    for (const f of h.flows ?? []) assert.ok(ids.has(f), `${k} → workflow ${f}`)
    for (const t of h.terms ?? []) assert.ok(terms.has(t), `${k} → term ${t}`)
  }
})
