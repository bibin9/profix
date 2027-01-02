import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { einvTone } from '../src/components/EInvSend'
import { AR } from '../src/lib/i18n'
import { EINVSEND_AR } from '../src/lib/i18n-einvsend'

/* Report step 3B (21 Dec): the e-invoice status, Send, Send again and Check status, and the connection in Setup. */
const src = readFileSync(new URL('../src/components/EInvSend.tsx', import.meta.url), 'utf8')
const page = readFileSync(new URL('../src/pages/ServerEInvoicing.tsx', import.meta.url), 'utf8')
/* 25 Dec: the provider's setup and the e-invoices received are part of the same screens */
const more = ['../src/components/EInvProvider.tsx', '../src/components/EInvReceived.tsx'].map(f => readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n')
const server = readFileSync(new URL('../server/src/routes/einvSend.ts', import.meta.url), 'utf8') + readFileSync(new URL('../server/src/einvAsp.ts', import.meta.url), 'utf8') + readFileSync(new URL('../server/src/einvWork.ts', import.meta.url), 'utf8')

test('every word put through the translation on the new parts has Arabic', () => {
  const said = [...`${src}\n${more}`.matchAll(/\bt[f]?\('((?:[^'\\]|\\.)+)'/g), ...page.matchAll(/\btr\('((?:[^'\\]|\\.)+)'/g)].map(m => m[1]!)
  const both = [...src.matchAll(/\bt\([a-zA-Z.!? ]+\? '([^']+)' : '([^']+)'\)/g)].flatMap(m => [m[1]!, m[2]!])
  // every sentence, however the choice between them is written, and every field, title and state of the new parts
  const plain = (x: string) => x.replace(/\\'/g, "'")
  const wide = [...`${src}\n${more}\n${page.slice(page.indexOf('einv-live') - 200, page.indexOf('einv-not-connected'))}`.matchAll(/'((?:[A-Z]|\{no\}|\{n\})(?:[^'\\\n]|\\.)*[ .)](?:[^'\\\n]|\\.)*)'/g)].map(m => plain(m[1]!)).filter(x => !/^(X-|Try-)/.test(x))
  const fields = [...`${src}\n${more}`.matchAll(/(?:<Field label|title)="([^"]+)"/g), ...more.matchAll(/label: '([^']+)'/g)].map(m => m[1]!)
  const missingWide = [...new Set([...wide, ...fields])].filter(k => !AR[k])
  assert.deepEqual(missingWide, [])
  assert.ok(said.length >= 40 && both.length >= 6, `found ${said.length} and ${both.length}`)
  const missing = [...said, ...both].map(plain).filter(k => !AR[k])
  assert.deepEqual(missing, [])
})

test('the messages the server gives for a blocked Send, and the test connection\'s answers, have Arabic', () => {
  for (const m of ['Set up e-invoicing first.', 'TallyPrime sends your e-invoices, not PROfixs.', 'Set the go-live date in Setup first.', 'Save the connection key first.', 'Sending is switched off.',
    'The test connection answered. Nothing leaves PROfixs on it.', 'The test connection takes any key of 12 characters or more.', 'The saved key cannot be read on this server any more. Save it again.']) {
    assert.ok(server.includes(m), `the server still says: ${m}`)
    assert.ok(AR[m], `Arabic for: ${m}`)
  }
  for (const s of ['Not sent', 'Queued', 'Sent', 'Accepted', 'Rejected'].flatMap(x => [x, `${x} (test)`]).filter(x => x !== 'Not sent (test)')) assert.ok(AR[s], `Arabic for the status ${s}`)
})

test('the Arabic added here changes no word that was already translated', () => {
  for (const [k, v] of Object.entries(EINVSEND_AR)) if (AR[k] !== v) assert.ok(['Sent', 'Accepted', 'Rejected', 'No answer', 'Failed', 'Send', 'Send again'].includes(k), `${k} keeps its earlier Arabic on purpose`)
})

test('each status has its own colour; no status is grey but Not sent', () => {
  assert.equal(einvTone('accepted'), 'green')
  assert.equal(einvTone('rejected'), 'red')
  assert.equal(einvTone('sent'), 'blue')
  assert.equal(einvTone('queued'), 'amber')
  assert.equal(einvTone(''), 'neutral')
  assert.equal(einvTone(null), 'neutral')
})

test('each button shows only when it is the valid next step, and the key field never shows the key', () => {
  assert.match(src, /\{s\.canSend && <Btn/)
  assert.match(src, /\{s\.canSendAgain && <Btn/)
  assert.match(src, /\{s\.canCheck && <Btn/)
  assert.match(src, /\{s\.canRetry && <Btn/)
  assert.match(src, /\{c\.keyHint && !c\.receiving && c\.testOk && <Btn/)
  for (const b of ['canBill', 'canDone', 'canAside', 'canBack']) assert.match(more, new RegExp(`\\{x\\.${b} &&`))
  assert.match(src, /type="password" autoComplete="off"/)
  assert.match(src, /\{c\.keyHint && !c\.sending && c\.testOk && <Btn/, 'Switch sending on only after a passed test')
  assert.match(src, /\{c\.sending && <Btn variant="danger"/, 'Switch sending off only while it is on')
})

test('words that other screens already had in Arabic keep it: the new lists never replace them', async () => {
  const { AR } = await import('../src/lib/i18n')
  assert.deepEqual([AR['Failed'], AR['No answer'], AR['Send'], AR['Live'], AR['Stopped']], ['فشلت', 'لم يرد', 'أرسل', 'ساري', 'متوقف'])
})
