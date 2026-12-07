/**
 * Sample company for demos and testing: the prototype's fictional Marwa Coast Trading LLC,
 * with Dubai, Sharjah and Abu Dhabi. Run once on an empty database after `npm run migrate`.
 * Passwords come from SEED_PASSWORD (default Profix-demo-2026) and must be changed at first use in production.
 */
import { createPool } from './db.js'
import { seedSample, seedOpeningStock } from './sample.js'

const db = createPool(process.env.DATABASE_OWNER_URL)
const pw = process.env.SEED_PASSWORD ?? 'Profix-demo-2026'
const exists = await db.query(`SELECT 1 FROM company WHERE id='marwa'`)
if (exists.rowCount) {
  console.log('Sample company already exists.')
} else {
  await seedSample(db, pw)
  await seedOpeningStock(db)
  console.log('Created Marwa Coast Trading LLC. Sign in as layla@marwacoast.example')
}
await db.end()

