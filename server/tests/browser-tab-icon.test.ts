import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setup } from './helpers.js'
import { buildApp } from '../src/app.js'
import type { Db } from '../src/db.js'

/* Old logo in the browser tab (13 Dec): fixed-name files such as favicon.svg were sent as cacheable for a year,
   so a browser kept the old green "P" icon after the logo changed. Only hashed bundles may be kept that long. */
let db: Db, teardown: () => Promise<void>
before(async () => { ({ db, teardown } = await setup()) })
after(async () => teardown?.())

test('icons are served with their types and re-checked within the hour; hashed bundles stay immutable', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'profix-icons-'))
  await mkdir(path.join(dir, 'assets'))
  await writeFile(path.join(dir, 'index.html'), '<!doctype html><title>PROfixs</title>')
  await writeFile(path.join(dir, 'assets', 'index-ABC.js'), 'console.log(1)')
  for (const f of ['favicon.svg', 'favicon.ico', 'apple-touch-icon.png', 'icon-192.png', 'site.webmanifest']) await writeFile(path.join(dir, f), 'x')
  const web = await buildApp(db, { webDir: dir })
  try {
    const want: Record<string, RegExp> = { 'favicon.svg': /svg/, 'favicon.ico': /icon/, 'apple-touch-icon.png': /png/, 'icon-192.png': /png/, 'site.webmanifest': /manifest\+json/ }
    for (const [f, type] of Object.entries(want)) {
      const r = await web.inject({ method: 'GET', url: `/${f}?v=2` })
      assert.equal(r.statusCode, 200, f); assert.match(String(r.headers['content-type']), type, f)
      assert.equal(r.headers['cache-control'], 'public, max-age=3600', f)
    }
    assert.match(String((await web.inject({ method: 'GET', url: '/assets/index-ABC.js' })).headers['cache-control']), /max-age=31536000, immutable/)
    assert.equal((await web.inject({ method: 'GET', url: '/' })).headers['cache-control'], 'no-cache')
  } finally { await web.close(); await rm(dir, { recursive: true, force: true }) }
})
