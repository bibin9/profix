/* Report step 4 (21 Dec): the setup checklist on a new company's Home. The server side (which company gets it, each step
   ticking itself, Do later, hide, every role and company) is tested in server/tests/setup-checklist.test.ts; the screens,
   phone sizes and Arabic in e2e-server/…setup-checklist.spec.ts. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setLang, t } from '../src/lib/i18n'
import { SETUP_TEXT } from '../src/lib/setupChecklist'
import { MODULES } from '../src/lib/store'

test('the eight steps are those the server gives, in its order', () => {
  const server = readFileSync('server/src/routes/setup.ts', 'utf8')
  const ids = /SETUP_STEPS = \[([^\]]+)\]/.exec(server)![1]!.split(',').map(x => x.trim().replace(/'/g, ''))
  assert.deepEqual(Object.keys(SETUP_TEXT), ids)
})

test('each step opens a screen that exists, or the new quotation', () => {
  for (const [id, s] of Object.entries(SETUP_TEXT)) {
    if (s.go === 'quote-new') { assert.equal(id, 'first-sale'); continue }
    const m = MODULES.find(x => x.id === s.go.module)
    assert.ok(m, `${id}: module ${s.go.module}`)
    assert.ok(m.pages.some(p => p.id === s.go.page), `${id}: page ${s.go.module}/${s.go.page}`)
  }
})

test('every word on the checklist reads in Arabic', () => {
  setLang('ar')
  try {
    const words = [...Object.values(SETUP_TEXT).flatMap(s => [s.title, s.why, s.button]),
      'Set up your company', 'Your company is set up', 'Hide checklist', 'Close the checklist', 'Do later', 'Put back on the list', 'Hide it for good', 'Keep it']
    for (const w of words) assert.notEqual(t(w), w, `no Arabic for "${w}"`)
  } finally { setLang('en') }
})

test('Home shows the checklist, outside Customize home; the tour is kept', () => {
  const home = readFileSync('src/reports/Home.tsx', 'utf8')
  assert.match(home, /\{!editing && <SetupChecklist \/>\}/)
  assert.match(readFileSync('src/components/Tour.tsx', 'utf8'), /export function Tour\(\)/)
})

test('a done step has no buttons; Do later shows only on a step still to do', () => {
  const c = readFileSync('src/components/SetupChecklist.tsx', 'utf8')
  assert.match(c, /\{!s\.done && <div className="setup-actions">/)
  assert.match(c, /\{s\.later\s*\? <Btn[\s\S]*?setup-back-[\s\S]*?: <Btn[\s\S]*?setup-later-/)
})
