/* The Owner's request, 26 Dec: no screen names another ERP ("Cost centres follow ERPNext's idea…"). Systems PROfixs really
 * connects to or imports from (Tally, WooCommerce, Zoho Mail) are still named where the connection is set up. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

const root = new URL('../src/', import.meta.url)
const OTHERS = /ERP ?Next|Frappe|Odoo|Vertics|HubSpot|Salesforce|QuickBooks|NetSuite|Business Central|Zoho(?! Mail)|(?:\bas in|\blike|\bsimilar to) Tally|كما في Tally/

test('no text on a screen compares PROfixs with another product', () => {
  const files = (readdirSync(root, { recursive: true }) as string[]).filter(f => /\.tsx?$/.test(f))
  assert.ok(files.length > 100, 'the files were not found')
  const found: string[] = []
  for (const f of files) {
    const code = readFileSync(new URL(f.replaceAll('\\', '/'), root), 'utf8').replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')).replace(/(^|\s)\/\/.*$/gm, '$1')
    code.split('\n').forEach((l, i) => { if (OTHERS.test(l) && !/[Ss]pelt (?:exactly )?as in Tally/.test(l)) found.push(`${f}:${i + 1} ${l.trim().slice(0, 120)}`) })
  }
  assert.deepEqual(found, [])
})
