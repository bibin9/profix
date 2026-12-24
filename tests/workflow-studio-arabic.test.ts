/* Workflow Studio in Arabic (QA report, 23 Dec: tabs, Approvers, Versions, step names and more stayed in English). Every sentence the
 * Studio's screens show, and every name in the server's list of documents, rules and settings, has its Arabic. A new one
 * without it fails here, with its text. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { AR, setLang, tCount, tf } from '../src/lib/i18n'
import { lateText, onWord, reasonText, whoName } from '../src/lib/setupWords'

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const unquote = (s: string) => s.replace(/\\(.)/g, '$1')
const english = (s: string) => /[A-Za-z]{2}/.test(s) && !/^https?:/.test(s)
const STUDIO = ['src/pages/ProcessSetup.tsx', ...readdirSync(new URL('../src/pages/process', import.meta.url)).map(f => `src/pages/process/${f}`)]
const lost = (keys: string[]) => [...new Set(keys)].filter(k => english(k) && !(k in AR))

test('every sentence on the Studio screens has its Arabic', () => {
  const keys: string[] = []
  for (const f of STUDIO) {
    const s = read(f)
    for (const m of s.matchAll(/\b(?:tx|tr|t|tf|tfParts)\(\s*'((?:[^'\\]|\\.)+)'/g)) keys.push(unquote(m[1]!))
    for (const m of s.matchAll(/<(?:Field|Modal|Section|EmptyState|PageHeader)\s[^>]*?\b(?:label|title)="([^"]+)"/g)) keys.push(m[1]!)
  }
  assert.ok(keys.length > 300, `only ${keys.length} sentences found: the search is broken`)
  assert.deepEqual(lost(keys), [])
})

test('every document, rule, setting and step the server names has its Arabic', () => {
  const s = read('server/src/process/model.ts'), keys = [...s.matchAll(/\b(?:label|help|locked)\s*:\s*'((?:[^'\\]|\\.)+)'/g)].map(m => unquote(m[1]!))
  assert.ok(keys.length > 80, `only ${keys.length} names found: the search is broken`)
  assert.deepEqual(lost(keys), [])
})

test('counts and joined sentences read as Arabic, and English is left as it was', () => {
  const latin = /[A-Za-z]{3}/
  try {
    setLang('en')
    assert.equal(onWord(), 'On'); assert.equal(whoName('Owner'), 'Owner')
    assert.equal(tf('Level {no}: choose at least one approver.', { no: 2 }).replace(/[\u2066-\u2069]/g, ''), 'Level 2: choose at least one approver.')
    setLang('ar')
    for (const s of [onWord(), whoName('Owner'), whoName('Owner (not set: the Owner decides)'), whoName('Owner (HR & Payroll Officer cannot approve this one)'), tCount(3, 'approval rule', 'approval rules')]) assert.ok(!latin.test(s), s)
    for (const s of [lateText(''), reasonText('')]) assert.equal(s, '')
  } finally { setLang('en') }
})
