import { createPool, migrate } from './db.js'
import { existsSync } from 'node:fs'
import { buildApp } from './app.js'
import { syncAdmin } from './admin-sync.js'

// The screens: WEB_DIR when set, otherwise the server build next to this folder when it was built (so a host
// that runs the build but was not given WEB_DIR still serves the app instead of an empty page).
if (!process.env.WEB_DIR && existsSync(new URL('../../dist-server/index.html', import.meta.url))) {
  process.env.WEB_DIR = new URL('../../dist-server', import.meta.url).pathname
}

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
  // also at start-up, in case the host skipped the release step: the sample company's admin sign-in is kept working
  await syncAdmin(owner).catch(e => console.error('admin-sync failed:', e))
  await owner.end()
}
const db = createPool()
const app = await buildApp(db, { logger: true })
await app.listen({ port: Number(process.env.PORT ?? 4000), host: '0.0.0.0' })
