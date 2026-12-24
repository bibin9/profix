import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as client from '../src/lib/waConnection'
import * as server from '../server/src/waRules'
import { AR } from '../src/lib/i18n'
import { WACONN_AR, WA_STATUS_AR } from '../src/lib/i18n-waconn'

/* WhatsApp PR 1 (22 Dec), the server version's screens: Settings › WhatsApp, the popups, and the WhatsApp line on a
   customer's panel. (tests/whatsapp.test.ts is the browser demo's own WhatsApp, which this step leaves as it is.) */
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const page = read('src/pages/ServerWhatsApp.tsx'), comp = read('src/components/WaServer.tsx'), lib = read('src/lib/waConnection.ts')
const routes = read('server/src/routes/whatsapp.ts'), provider = read('server/src/waProvider.ts'), rules = read('server/src/waRules.ts')

test("the screens' copy of the rules gives the same answers as the server's", () => {
  const bodies = ['Dear {{1}}, invoice {{2}} is ready. Thank you.', '{{1}}, hello.', 'Dear {{1}}, it is {{2}}', 'Dear {{1}} and {{3}}.', 'Dear {{2}} and {{1}}.', 'Dear {{name}}.', 'Dear {{ 1 }}, hi.',
    '', '   ', `Dear {{1}}, ${'x'.repeat(1100)}.`, 'No placeholders at all.', 'Dear {{1}}, {{1}} again.', 'عزيزي {{1}}، شكراً.']
  const names = ['invoice_issued', 'Invoice', 'with-dash', '', 'a'.repeat(513), 'ok_2']
  const varSets: string[][] = [[], ['contact'], ['contact', 'docNo'], ['contact', 'nope'], ['contact', 'docNo', 'amount']]
  for (const body of bodies) for (const name of names) for (const vars of varSets) for (const language of ['en', 'ar', 'fr']) {
    const t = { name, language, body, vars }
    assert.deepEqual(client.templateProblems(t), server.templateProblems(t), JSON.stringify(t))
  }
  for (const n of ['050 123 4567', '+971 4 555 0141', '00971-55-730-1142', '+44 7700 900123', 'abc', '', '12', '04 555 0100', '+971 50 000 0000']) {
    assert.equal(client.waNumber(n), server.waNumber(n), n)
    assert.equal(client.showNumber(n), server.showNumber(n), n)
    assert.equal(client.mobileProblem(n), server.mobileProblem(n), n)
    assert.equal(client.isUaeLandline(n), server.isUaeLandline(n), n)
  }
  assert.deepEqual([...client.WA_VALUE_IDS], [...server.WA_VALUES])
  assert.equal(client.BODY_MAX, server.BODY_MAX)
  assert.equal(client.showNumber('+971 4 555 0100'), '+971 4 555 0100')
  assert.equal(client.showNumber('0501234567'), '+971 50 123 4567')
})

test('each status has its own colour and words; a test message says so', () => {
  assert.equal(client.msgTone('read'), 'green'); assert.equal(client.msgTone('delivered'), 'teal'); assert.equal(client.msgTone('sent'), 'blue')
  assert.equal(client.msgTone('queued'), 'amber'); assert.equal(client.msgTone('failed'), 'red'); assert.equal(client.msgTone(''), 'neutral')
  assert.equal(client.msgLabel({ status: 'delivered', test: true }), 'Delivered (test)')
  assert.equal(client.msgLabel({ status: 'read', test: false }), 'Read')
  assert.ok(client.msgOpen('sent') && client.msgOpen('delivered') && client.msgOpen('queued') && !client.msgOpen('read') && !client.msgOpen('failed'))
  assert.equal(client.metaTone('approved'), 'green'); assert.equal(client.metaTone('rejected'), 'red'); assert.equal(client.metaTone('pending'), 'amber'); assert.equal(client.metaTone('not_submitted'), 'neutral')
  assert.equal(client.optTone('in'), 'green'); assert.equal(client.optTone('out'), 'red'); assert.equal(client.optTone('none'), 'neutral')
  assert.equal(client.approvalLabel({ approvedAt: null }), 'Draft')
  assert.equal(client.approvalLabel({ approvedAt: '2026-12-22T10:00:00Z' }), 'Approved by the Owner')
  const st = (approvedAt: string | null, metaStatus: client.WaMetaStatus, problems: string[] = []) => client.templateStage({ approvedAt, metaStatus, problems })
  assert.match(st('x', 'approved'), /Ready to use/)
  assert.match(st(null, 'not_submitted', ['p']), /Fix the problems/)
  assert.match(st(null, 'not_submitted'), /The Owner approves it/)
  assert.match(st('x', 'not_submitted'), /Submit it to Meta/)
  assert.match(st('x', 'pending'), /With Meta/)
  assert.match(st(null, 'rejected'), /Meta rejected it/)
})

test('the template editor keeps one value for each placeholder, and the preview names what fills each', () => {
  assert.deepEqual(client.fitVars('Dear {{1}}, {{2}} and {{3}}.', ['contact']), ['contact', '', ''])
  assert.deepEqual(client.fitVars('Dear {{1}}.', ['contact', 'docNo']), ['contact'])
  assert.deepEqual(client.fitVars('No values.', ['contact']), [])
  assert.equal(client.previewBody('Dear {{1}}, invoice {{2}}.', ['contact', 'docNo'], v => (v === 'contact' ? 'Contact name' : 'Document number')), 'Dear [Contact name], invoice [Document number].')
  assert.equal(client.previewBody('Dear {{1}}, invoice {{2}}.', ['contact', ''], () => 'Contact name'), 'Dear [Contact name], invoice {{2}}.')
})

test('every word the new screens put through the translation has Arabic, and the Arabic added changes no earlier word', () => {
  const said = new Set<string>()
  for (const s of [page, comp, lib]) {
    for (const m of s.matchAll(/\bt[f]?\('((?:[^'\\]|\\.)+)'/g)) said.add(m[1]!.replace(/\\'/g, "'"))
    for (const m of s.matchAll(/>([A-Z][^<>{}]+)<\/Btn>/g)) said.add(m[1]!.trim())
    for (const m of s.matchAll(/\? '([A-Z][^']+)' : '([A-Z][^']+)'/g)) { said.add(m[1]!); said.add(m[2]!) }
    for (const m of s.matchAll(/\b(?:title|label|button|text|ok)[=:] ?["']([A-Z][^"']+)["']/g)) said.add(m[1]!.replace(/\\'/g, "'"))
  }
  assert.ok(said.size >= 140, `found ${said.size}`)
  assert.deepEqual([...said].filter(k => !(k in AR)), [])
  // a status, a step's label and an option: each has Arabic
  for (const k of [...Object.values(client.MSG_LABEL).map(x => `${x} (test)`), ...Object.values(client.META_LABEL), ...Object.values(client.OPT_LABEL), ...server.OPT_HOW, server.STOP_HOW,
    ...Object.values(server.WA_KIND_LABEL), ...Object.values(server.WA_VALUE_LABEL)]) assert.ok(AR[k], `Arabic for ${k}`)
  for (const k of Object.values(client.MSG_LABEL)) assert.ok(WA_STATUS_AR[k], `Arabic for the status ${k}`)
  // "Read" on its own is a button elsewhere (read a document): the status keeps its Arabic apart
  assert.ok(!('Read' in WACONN_AR))
  // each word added here reads as written here: none takes the place of an earlier word, so no other screen reads differently
  assert.deepEqual(Object.entries(WACONN_AR).filter(([k, v]) => AR[k] !== v).map(([k]) => k), [])
})

test("the server's reasons for a refusal, and the test connection's answers, have Arabic", () => {
  const reasons = [...routes.matchAll(/^  '[a-z-]+': "?'?(.+?)'?"?,$/gm)].map(m => m[1]!)
  assert.equal(reasons.length, 7, reasons.join(' | '))
  for (const r of reasons) assert.ok(AR[r], `Arabic for: ${r}`)
  for (const m of ['Save the access token first.', 'Sending is switched off.', 'The saved access token cannot be read on this server any more. Save it again.',
    'This customer is opted in already.', 'This customer has opted out already.', 'Only the Owner can approve a WhatsApp template.', 'Test the connection before switching sending on.']) {
    assert.ok(routes.includes(m), `the server still says: ${m}`); assert.ok(AR[m], `Arabic for: ${m}`)
  }
  for (const m of ['The test connection answered. Nothing leaves PROfix on it.', 'The test connection takes any access token of 12 characters or more.', 'Fill in the WhatsApp number, the phone number ID and the WhatsApp Business Account ID first.']) {
    assert.ok(provider.includes(m), `the test connection still says: ${m}`); assert.ok(AR[m], `Arabic for: ${m}`)
  }
  for (const m of ['Enter the mobile number they use for WhatsApp.', 'That is a landline, so it has no WhatsApp. Use a mobile number (05…).', 'Give the template a name.', 'Write the message.']) {
    assert.ok(rules.includes(m)); assert.ok(AR[m], `Arabic for: ${m}`)
  }
})

test('each button shows only when it is the valid next step; the token is never shown', () => {
  assert.match(page, /\{c\.tokenHint && c\.detailsDone && c\.testOk && !c\.sending && <Btn variant="primary" onClick=\{\(\) => setPop\('on'\)\}/, 'Switch sending on only after a passed test')
  assert.match(page, /\{c\.sending && <Btn variant="danger" onClick=\{\(\) => setPop\('off'\)\}/, 'Switch sending off only while it is on')
  assert.match(page, /\{c\.tokenHint && <Btn disabled=\{busy\} onClick=\{test\}/, 'Test only with a token')
  assert.match(page, /\{x\.canApprove && !dirty && <Btn/)
  assert.match(page, /\{x\.canSubmit && !dirty && <Btn/)
  assert.match(page, /\{x\.canCheck && !dirty && <Btn/)
  assert.match(page, /\{d\.startersMissing > 0 && <Btn/)
  assert.match(page, /r\.canCheck \? <Btn/)
  assert.match(page, /\{d\.can\.simulate && inCount > 0 && <Btn/)
  assert.match(page, /type="password" autoComplete="off"/)
  assert.match(comp, /\{d\.can\.optIn && <Btn/)
  assert.match(comp, /\{d\.can\.optOut && <Btn/)
  assert.match(comp, /\{d\.can\.send && !d\.blocked && d\.templates\.length > 0 && <Btn/)
  assert.match(comp, /\{m\.canCheck && <Btn/)
  assert.match(comp, /sent\.canCheck && <Btn/)
  // the switch and the token's removal each ask first, in a popup
  assert.match(page, /title: 'Switch sending on\?'/); assert.match(page, /title: 'Switch sending off\?'/); assert.match(page, /title: 'Remove the access token\?'/)
})

test('the server version gets the new screen; the browser demo keeps its own WhatsApp page and Send by WhatsApp popup', () => {
  const app = read('src/App.tsx')
  assert.match(app, /route\.page === 'whatsapp' \? \(SERVER \? <ServerWhatsAppPage \/> : <WhatsAppPage \/>\)/)
  const drawer = read('src/drawers/Masters.tsx')
  assert.match(drawer, /\{type === 'customers' && server && <WaCustomerLine id=\{p\.id\} \/>\}/)
  // the demo's popup is not touched by this step: it still sends the demo's way on the server
  const popup = read('src/components/WhatsApp.tsx')
  assert.ok(!/waServer|WaServer|waConnection/.test(popup))
  assert.match(popup, /if \(SERVER\) \{/)
})
