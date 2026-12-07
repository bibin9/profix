import pg from 'pg'
import type { FastifyInstance } from 'fastify'
import { createPool, migrate, type Db } from '../src/db.js'
import { buildApp } from '../src/app.js'
import { seedSample } from '../src/sample.js'

export const PW = 'Profix-test-2026'
const ADMIN_URL = process.env.TEST_ADMIN_URL ?? 'postgres://profix:profix@localhost:5432/postgres'

/** A fresh database with the migrations and sample company, and the app on top of it. */
export async function setup(): Promise<{ app: FastifyInstance; db: Db; teardown: () => Promise<void> }> {
  const name = `profix_test_${process.pid}_${Date.now()}`
  const admin = new pg.Client({ connectionString: ADMIN_URL })
  await admin.connect()
  await admin.query(`CREATE DATABASE ${name}`)
  const db = createPool(ADMIN_URL.replace(/\/[^/]+$/, `/${name}`))
  await migrate(db)
  await seedSample(db, PW)
  const app = await buildApp(db)
  return {
    app, db,
    teardown: async () => { await app.close(); await db.end(); await admin.query(`DROP DATABASE ${name}`); await admin.end() },
  }
}

/** Sign in and return the session cookie header. */
export async function login(app: FastifyInstance, email: string, password = PW): Promise<string> {
  const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } })
  if (r.statusCode !== 200) throw new Error(`login ${email}: ${r.statusCode} ${r.body}`)
  const c = r.cookies.find(c => c.name === 'profix_session')!
  return `profix_session=${c.value}`
}
