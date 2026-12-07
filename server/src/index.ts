import { createPool, migrate } from './db.js'
import { buildApp } from './app.js'

// On a host that gives one database URL (Railway), the application role's URL is the owner's with the
// profix_app user and APP_DB_PASSWORD swapped in, so only the owner URL and that password need setting.
if (!process.env.DATABASE_URL && process.env.DATABASE_OWNER_URL && process.env.APP_DB_PASSWORD) {
  const u = new URL(process.env.DATABASE_OWNER_URL)
  u.username = 'profix_app'
  u.password = encodeURIComponent(process.env.APP_DB_PASSWORD)
  process.env.DATABASE_URL = u.toString()
}

if (process.env.DATABASE_OWNER_URL) {
  const owner = createPool(process.env.DATABASE_OWNER_URL)
  await migrate(owner)
  await owner.end()
}
const db = createPool()
const app = await buildApp(db, { logger: true })
await app.listen({ port: Number(process.env.PORT ?? 4000), host: '0.0.0.0' })
