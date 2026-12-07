import { createPool, migrate } from './db.js'
import { buildApp } from './app.js'

if (process.env.DATABASE_OWNER_URL) {
  const owner = createPool(process.env.DATABASE_OWNER_URL)
  await migrate(owner)
  await owner.end()
}
const db = createPool()
const app = await buildApp(db, { logger: true })
await app.listen({ port: Number(process.env.PORT ?? 4000), host: '0.0.0.0' })
