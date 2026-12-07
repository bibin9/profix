import { createPool, migrate } from './db.js'

const owner = createPool(process.env.DATABASE_OWNER_URL)
const applied = await migrate(owner)
console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date.')
await owner.end()
