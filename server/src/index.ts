import { createPool, migrate } from './db.js'
import { buildApp } from './app.js'

const db = createPool()
await migrate(db)
const app = await buildApp(db, { logger: true })
await app.listen({ port: Number(process.env.PORT ?? 4000), host: '0.0.0.0' })
