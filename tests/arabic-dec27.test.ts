/* 27 Dec: Arabic for the CRM screens, Pending Deliveries, Home's leftovers, Navigation settings and the PROfix Assist
 * screens. Every new key has Arabic, keeps its {values}, and the English screen reads exactly as before. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AR, setLang, t, tAs, tf } from '../src/lib/i18n'
import { DEC27_AR } from '../src/lib/i18n-dec27'
import { stageWord, ownerWord } from '../src/lib/stages'

const inAr = <T>(f: () => T): T => { setLang('ar'); try { return f() } finally { setLang('en') } }
const strip = (s: string) => s.replace(/[⁦-⁩]/g, '')
const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort()

test('every new key has non-empty Arabic, written in Arabic letters', () => {
  const keys = Object.keys(DEC27_AR)
  assert.ok(keys.length > 300, `only ${keys.length} keys`)
  for (const k of keys) {
    const v = DEC27_AR[k]!
    assert.ok(v.trim().length > 0, `no Arabic for "${k}"`)
    assert.match(v, /[\u0600-\u06FF]/, `"${k}" has no Arabic letters: ${v}`)
  }
})

test('every {placeholder} in a key appears in its Arabic, and no other', () => {
  for (const [k, v] of Object.entries(DEC27_AR)) assert.deepEqual(holes(v), holes(k), `"${k}" -> "${v}"`)
})

test('the new keys reach the merged dictionary (an older Arabic for the same English keeps winning)', () => {
  for (const [k, v] of Object.entries(DEC27_AR)) assert.equal(AR[k], v, `"${k}" is shadowed by an older entry`)
})

test('English reads exactly as the English key, with the values filled in', () => {
  assert.equal(tf('{n} open deals', { n: 5 }), '5 open deals')
  assert.equal(tf('Move {no} forward to {stage}', { no: 'DEAL-2026-00003', stage: 'Qualified' }), 'Move DEAL-2026-00003 forward to Qualified')
  assert.equal(tf('{pct}% · weighted {amt}', { pct: 10, amt: 'AED 3,538' }), '10% · weighted AED 3,538')
  assert.equal(t('Tick several leads to change their owner, status or campaign together'), 'Tick several leads to change their owner, status or campaign together')
  assert.equal(tAs('On', 'switch'), 'On')
  assert.equal(tAs('Call', 'activity'), 'Call')
  assert.equal(stageWord('Proposal'), 'Proposal')
  assert.equal(ownerWord('Unassigned'), 'Unassigned')
})

test('Arabic: shipped stage names translate, a stage the company named itself stays as typed', () => {
  inAr(() => {
    assert.equal(stageWord('Lead'), 'عميل محتمل')
    assert.equal(stageWord('Proposal'), 'عرض السعر')
    assert.equal(stageWord('Negotiation'), 'التفاوض')
    assert.equal(stageWord('Contract signed'), 'Contract signed')
    assert.equal(stageWord('Visit'), 'Visit')
    assert.equal(ownerWord('Unassigned'), 'غير مخصّص')
    assert.equal(ownerWord('Aisha Karim'), 'Aisha Karim')
  })
})

test('Arabic: sentences with values keep the values left to right and the words in Arabic', () => {
  inAr(() => {
    assert.equal(strip(tf('{n} open deals', { n: 5 })), 'صفقات مفتوحة: 5')
    assert.equal(strip(tf('Move {no} back to {stage}', { no: 'DEAL-2026-00003', stage: stageWord('Lead') })), 'إرجاع DEAL-2026-00003 إلى عميل محتمل')
    assert.ok(tf('{n} rated hot', { n: 3 }).includes('\u20683\u2069'))
    assert.equal(tAs('On', 'switch'), 'تشغيل')
    assert.equal(tAs('Off', 'switch'), 'إيقاف')
    assert.equal(tAs('Call', 'activity'), 'مكالمة هاتفية')
    // a word with no Arabic for its place falls back to its usual Arabic
    assert.equal(tAs('Meeting', 'activity'), t('Meeting'))
  })
})
