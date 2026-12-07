import pg from 'pg'
import type { FastifyInstance } from 'fastify'
import { createPool, migrate, type Db } from '../src/db.js'
import { buildApp } from '../src/app.js'
import { seedSample, seedOpeningStock } from '../src/sample.js'

export const PW = 'Profix-test-2026'
const ADMIN_URL = process.env.TEST_ADMIN_URL ?? 'postgres://profix:profix@localhost:5432/postgres'

/** A fresh database with the migrations and sample company, and the app on top of it. */
export async function setup(): Promise<{ app: FastifyInstance; db: Db; owner: Db; teardown: () => Promise<void> }> {
  const name = `profix_test_${process.pid}_${Date.now()}`
  const admin = new pg.Client({ connectionString: ADMIN_URL })
  await admin.connect()
  await admin.query(`CREATE DATABASE ${name}`)
  const owner = createPool(ADMIN_URL.replace(/\/[^/]+$/, `/${name}`))
  await migrate(owner)
  await seedSample(owner, PW)
  await seedOpeningStock(owner)
  const appUrl = new URL(ADMIN_URL.replace(/\/[^/]+$/, `/${name}`))
  appUrl.username = 'profix_app'; appUrl.password = process.env.APP_DB_PASSWORD ?? 'profix_app'
  const db = createPool(appUrl.toString())
  const app = await buildApp(db)
  return {
    app, db, owner,
    teardown: async () => { await app.close(); await db.end(); await owner.end(); await admin.query(`DROP DATABASE ${name} WITH (FORCE)`); await admin.end() },
  }
}

/** Sign in and return the session cookie header. */
export async function login(app: FastifyInstance, email: string, password = PW): Promise<string> {
  const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } })
  if (r.statusCode !== 200) throw new Error(`login ${email}: ${r.statusCode} ${r.body}`)
  const c = r.cookies.find(c => c.name === 'profix_session')!
  return `profix_session=${c.value}`
}
