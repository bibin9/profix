import { test } from 'node:test'
import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'

// PF8-010 (26 Dec): a plain div or span may not carry aria-label: a screen reader is free to drop it. The Featured box of the
// Report Library had one, and so had 22 other places. Each needs a role that takes a name (group, img, progressbar) or none.
test('no plain element carries a name without a role', () => {
  const bad: string[] = []
  for (const f of globSync('src/**/*.tsx')) {
    const s = readFileSync(f, 'utf8')
    for (const m of s.matchAll(/<(div|span|p|dl|dd|b|small|i)\s/g)) {
      // to the end of the opening tag: braces are balanced, so the arrow of a handler does not end it
      let end = m.index + m[0].length
      for (let depth = 0; end < s.length && !(s[end] === '>' && depth === 0); end++) depth += s[end] === '{' ? 1 : s[end] === '}' ? -1 : 0
      const tag = s.slice(m.index, end)
      if (tag.includes('aria-label=') && !tag.includes('role=')) bad.push(`${f}: ${tag.slice(0, 120)}`)
    }
  }
  assert.deepEqual(bad, [])
})
