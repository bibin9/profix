// Every stylesheet under src/ must close each block it opens. Vite joins all CSS into one bundle, so one missing "}"
// in any file nests every later rule (including other files' rules) inside the unclosed block. In round 3 a lost "}"
// after a phone-width @media block made the whole Home page unstyled on desktop.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) return cssFiles(p)
    return p.endsWith('.css') ? [p] : []
  })
}

function balance(css: string): { depth: number; lowest: number } {
  const s = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""')
  let depth = 0
  let lowest = 0
  for (const c of s) {
    if (c === '{') depth++
    else if (c === '}') { depth--; lowest = Math.min(lowest, depth) }
  }
  return { depth, lowest }
}

test('every stylesheet under src closes each block it opens', () => {
  const files = cssFiles('src')
  assert.ok(files.length > 0, 'found no stylesheets under src')
  for (const f of files) {
    const { depth, lowest } = balance(readFileSync(f, 'utf8'))
    assert.equal(lowest, 0, `${f} closes a block it never opened`)
    assert.equal(depth, 0, `${f} leaves ${depth} block(s) open`)
  }
})

test('the balance check catches a missing closing brace', () => {
  assert.equal(balance('@media (max-width: 760px) { .a { color: red; }').depth, 1)
  assert.equal(balance('.a { content: "}"; } /* } */').depth, 0)
})
