import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/* BRD v1.2 BR-34 (compatibility): changes to the database only add. A migration that drops or renames a table or column,
 * changes a column's type, or deletes or empties stored rows would break old records, voucher references, reports or
 * integrations, so it needs its dependencies assessed first. Such a statement must carry a `-- compat:` note on the same or
 * the line before, saying what was checked (who reads it, what replaces it, how old rows are carried over).
 * The upgrade check (compat/upgrade-check.ts) then proves old rows and documents survive on real data. */
const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations')
const RISKY: [RegExp, string][] = [
  [/\bdrop\s+table\b/i, 'drops a table'],
  [/\bdrop\s+column\b/i, 'drops a column'],
  [/\brename\s+(column\s+)?\w+\s+to\b|\brename\s+to\b/i, 'renames'],
  [/\balter\s+column\s+\w+\s+(set\s+data\s+)?type\b/i, 'changes a column type'],
  [/^\s*truncate\b/i, 'empties a table'],
]
/** Deletes inside functions (sign-out removes its session) are behaviour, not a migration of data. */
function outsideFunctions(sql: string): string[] {
  const lines = sql.split('\n'); let inFn = false
  return lines.map(l => { if (/\$\$|\$[a-z_]+\$/i.test(l)) { const n = (l.match(/\$[a-z_]*\$/gi) ?? []).length; if (n % 2 === 1) inFn = !inFn; return '' } return inFn ? '' : l })
}

test('BR-34: migrations only add; any drop, rename, type change or emptying of a table says what was checked', () => {
  const files = readdirSync(DIR).filter(f => f.endsWith('.sql')).sort()
  assert.ok(files.length > 50)
  const found: string[] = []
  for (const f of files) {
    const raw = readFileSync(path.join(DIR, f), 'utf8').split('\n')
    const lines = outsideFunctions(raw.join('\n'))
    lines.forEach((l, i) => {
      const code = l.replace(/--.*$/, '')
      for (const [re, what] of RISKY) if (re.test(code) && !/--\s*compat:/i.test(raw[i]! + (raw[i - 1] ?? ''))) found.push(`${f}:${i + 1} ${what}: ${l.trim()}`)
      if (/^\s*delete\s+from\b/i.test(code) && !/--\s*compat:/i.test(raw[i]! + (raw[i - 1] ?? ''))) found.push(`${f}:${i + 1} deletes stored rows: ${l.trim()}`)
    })
  }
  assert.deepEqual(found, [])
})

test('BR-34: the guard itself catches a drop, a rename and a type change, and lets a noted one through', () => {
  const check = (sql: string) => outsideFunctions(sql).some(l => RISKY.some(([re]) => re.test(l.replace(/--.*$/, ''))) && !/--\s*compat:/i.test(l))
  assert.ok(check('ALTER TABLE item DROP COLUMN old_code;'))
  assert.ok(check('ALTER TABLE item RENAME COLUMN sku TO code;'))
  assert.ok(check('ALTER TABLE item ALTER COLUMN std_cost TYPE integer;'))
  assert.ok(!check('ALTER TABLE item ADD COLUMN picture text;'))
  assert.ok(!check('CREATE FUNCTION f() RETURNS void AS $$\n  DELETE FROM session;\n$$ LANGUAGE sql;'))
})
