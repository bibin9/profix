import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login, PW } from './helpers.js'
import type { Db } from '../src/db.js'

/* Sign in with a short username (such as "admin") as well as with an email. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
before(async () => { ({ app, owner, teardown } = await setup()) })
after(async () => teardown?.())
const signIn = (email: string, password: string) => app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } })

test('a user with a username signs in with it (any case) or with their email; a wrong password or unknown name is refused the same way', async () => {
  await owner.query(`UPDATE app_user SET username='admin' WHERE company_id='marwa' AND lower(email)='layla@marwacoast.example'`)
  const byName = await signIn('admin', PW)
  assert.equal(byName.statusCode, 200, byName.body)
  const cookie = await login(app, 'Admin')
  const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } })
  assert.equal(me.json().user.email, 'layla@marwacoast.example')
  assert.equal((await signIn('layla@marwacoast.example', PW)).statusCode, 200, 'the email still works')
  const wrong = await signIn('admin', 'not-the-password1')
  const unknown = await signIn('nobody', PW)
  assert.equal(wrong.statusCode, 401); assert.equal(unknown.statusCode, 401)
  assert.equal(wrong.json().error ?? wrong.json().message, unknown.json().error ?? unknown.json().message)
  assert.equal((await signIn('', PW)).statusCode, 400)
  // a second user cannot take the same username
  await assert.rejects(owner.query(`UPDATE app_user SET username='ADMIN' WHERE company_id='marwa' AND lower(email)='arjun@marwacoast.example'`))
})
