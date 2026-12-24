import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setup, login } from './helpers.js'
import { buildApp } from '../src/app.js'
import { PUBLIC_SITE_FILE } from '../src/routes/publicSite.js'
import type { Db } from '../src/db.js'
import type { FastifyInstance } from 'fastify'

/* Step 6, PR 1 of 4: the public pages. GET /api/public/site answers anyone with the settings file exactly as saved, with no
   session, no cookie and no database; nothing else can be done there. /site and the pages under it get the public
   pages' own HTML; "/" and the app's other addresses behave as before. */
let app: FastifyInstance, db: Db, owner: Db, teardown: () => Promise<void>
before(async () => { ({ app, db, owner, teardown } = await setup()) })
after(async () => teardown?.())

test('the settings answer anyone, with no session: exactly the file, no cookie, re-checked on each visit', async () => {
  const text = await readFile(PUBLIC_SITE_FILE, 'utf8')
  const r = await app.inject({ method: 'GET', url: '/api/public/site' })
  assert.equal(r.statusCode, 200)
  assert.equal(r.body, text)
  assert.deepEqual(r.json(), JSON.parse(text))
  assert.match(String(r.headers['content-type']), /^application\/json/)
  assert.equal(r.headers['cache-control'], 'no-cache')
  assert.equal(r.headers['set-cookie'], undefined)
  assert.equal(r.cookies.length, 0)
  // the decisions the pages depend on, as saved
  assert.equal(r.json().trialSignup, false)
  assert.equal(r.json().pricesConfirmed, false)
})

test('the settings hold no company or user data and the database is never asked', async () => {
  const pool = db as unknown as { query: (...a: unknown[]) => unknown; connect: (...a: unknown[]) => unknown }
  const { query, connect } = pool
  let asked = 0
  pool.query = (...a: unknown[]) => { asked++; return query.apply(pool, a) }
  pool.connect = (...a: unknown[]) => { asked++; return connect.apply(pool, a) }
  let r
  try { r = await app.inject({ method: 'GET', url: '/api/public/site' }) } finally { pool.query = query; pool.connect = connect }
  assert.equal(r.statusCode, 200)
  assert.equal(asked, 0, 'no database call')
  const names = (await owner.query<{ name: string }>('SELECT name FROM company')).rows.map(c => c.name)
  const emails = (await owner.query<{ email: string }>('SELECT email FROM app_user')).rows.map(u => u.email)
  assert.ok(names.length > 0 && emails.length > 0)
  for (const x of [...names, ...emails]) assert.ok(!r.body.includes(x), `the answer does not name ${x}`)
})

test('a signed-in person gets the same answer, and the session is left alone', async () => {
  const cookie = await login(app, 'layla@marwacoast.example')
  const r = await app.inject({ method: 'GET', url: '/api/public/site', headers: { cookie } })
  assert.equal(r.statusCode, 200)
  assert.equal(r.body, await readFile(PUBLIC_SITE_FILE, 'utf8'))
  assert.equal(r.headers['set-cookie'], undefined)
})

test('nothing can be written: POST, PUT, PATCH and DELETE find no route, and the file is unchanged', async () => {
  const before = await readFile(PUBLIC_SITE_FILE, 'utf8')
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
    const r = await app.inject({ method, url: '/api/public/site', payload: { trialSignup: true, pricesConfirmed: true } })
    assert.ok([404, 405].includes(r.statusCode), `${method} gives ${r.statusCode}`)
    assert.equal(r.headers['set-cookie'], undefined)
  }
  assert.equal(await readFile(PUBLIC_SITE_FILE, 'utf8'), before)
  assert.equal((await app.inject({ method: 'GET', url: '/api/public/site/other' })).statusCode, 404)
})

test('an edit to the file shows on the next request, with no restart; a broken file is not served', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'profix-public-'))
  const file = path.join(dir, 'public-site.json')
  const web = await buildApp(db, { publicSiteFile: file })
  try {
    await writeFile(file, '{"trialSignup":false,"pricesConfirmed":false,"currency":"AED"}')
    assert.equal((await web.inject({ method: 'GET', url: '/api/public/site' })).json().pricesConfirmed, false)
    await writeFile(file, '{"trialSignup":false,"pricesConfirmed":true,"currency":"AED"}')
    assert.equal((await web.inject({ method: 'GET', url: '/api/public/site' })).json().pricesConfirmed, true)
    await writeFile(file, '{"trialSignup": tru')
    const bad = await web.inject({ method: 'GET', url: '/api/public/site' })
    assert.equal(bad.statusCode, 503)
    assert.doesNotMatch(bad.body, /tru$/)
    await rm(file)
    assert.equal((await web.inject({ method: 'GET', url: '/api/public/site' })).statusCode, 503)
  } finally { await web.close(); await rm(dir, { recursive: true, force: true }) }
})

test('/site and its pages get the public pages’ HTML; "/" and the app’s addresses behave as before', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'profix-site-'))
  await mkdir(path.join(dir, 'assets'))
  await writeFile(path.join(dir, 'index.html'), '<!doctype html><title>PROfix app</title>')
  await writeFile(path.join(dir, 'site.html'), '<!doctype html><title>PROfix public pages</title>')
  await writeFile(path.join(dir, 'assets', 'site-ABC.js'), 'console.log(1)')
  const web = await buildApp(db, { webDir: dir })
  try {
    for (const url of ['/site', '/site/', '/site/pricing', '/site/compliance', '/site/tally', '/site/questions', '/site/questions?lang=ar', '/site/no-such-page']) {
      const r = await web.inject({ method: 'GET', url })
      assert.equal(r.statusCode, 200, url)
      assert.match(r.body, /PROfix public pages/, url)
      assert.match(String(r.headers['content-type']), /text\/html/, url)
      assert.equal(r.headers['cache-control'], 'no-cache', url)
      assert.equal(r.headers['set-cookie'], undefined, url)
    }
    // the sign-in page at "/" as before
    const home = await web.inject({ method: 'GET', url: '/' })
    assert.equal(home.statusCode, 200); assert.match(home.body, /PROfix app/); assert.equal(home.headers['cache-control'], 'no-cache')
    // a screen's address still goes to the app, a missing file is still a 404, the bundles still load
    const shared = await web.inject({ method: 'GET', url: '/finance/bills' })
    assert.equal(shared.statusCode, 302); assert.equal(shared.headers.location, '/#/finance/bills')
    assert.equal((await web.inject({ method: 'GET', url: '/sites' })).headers.location, '/#/sites')
    assert.equal((await web.inject({ method: 'GET', url: '/site/x.js' })).statusCode, 404)
    assert.equal((await web.inject({ method: 'GET', url: '/assets/site-ABC.js' })).statusCode, 200)
    assert.equal((await web.inject({ method: 'GET', url: '/api/nothing-here' })).statusCode, 404)
    // the settings are still answered when the screens are served too
    assert.equal((await web.inject({ method: 'GET', url: '/api/public/site' })).statusCode, 200)
  } finally { await web.close(); await rm(dir, { recursive: true, force: true }) }
})

test('a build made before the public pages keeps the old behaviour for /site', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'profix-old-'))
  await writeFile(path.join(dir, 'index.html'), '<!doctype html><title>PROfix app</title>')
  const web = await buildApp(db, { webDir: dir })
  try {
    const r = await web.inject({ method: 'GET', url: '/site/pricing' })
    assert.equal(r.statusCode, 302); assert.equal(r.headers.location, '/#/site/pricing')
  } finally { await web.close(); await rm(dir, { recursive: true, force: true }) }
})
