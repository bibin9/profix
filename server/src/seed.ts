/**
 * Sample company for demos and testing: the prototype's fictional Marwa Coast Trading LLC,
 * with Dubai, Sharjah and Abu Dhabi. Run once on an empty database after `npm run migrate`.
 * Passwords come from SEED_PASSWORD (default Profix-demo-2026) and must be changed at first use in production.
 */
import { createPool } from './db.js'
import { seedSample, seedOpeningStock } from './sample.js'
import { hashPassword } from './password.js'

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
// An admin sign-in with the Owner's rights, added once (also to a sample company loaded before it existed).
// It must set its own password at first sign-in.
const admin = await db.query(`SELECT 1 FROM app_user WHERE company_id='marwa' AND lower(email)='admin@marwacoast.example'`)
if (!admin.rowCount) {
  await db.query(`INSERT INTO app_user (company_id, id, email, username, name, role_id, all_branches, password_hash, must_change_pw) VALUES ('marwa','u-admin','admin@marwacoast.example','admin','Admin','owner',true,$1,true)`, [await hashPassword(pw)])
  console.log('Added admin@marwacoast.example (Owner rights; sets a new password at first sign-in).')
}
// The admin signs in with the username "admin" (no email needed).
await db.query(`UPDATE app_user SET username='admin' WHERE company_id='marwa' AND id='u-admin' AND username IS NULL
  AND NOT EXISTS (SELECT 1 FROM app_user WHERE lower(username)='admin')`)
// Until the admin has chosen their own password, the starting password follows SEED_PASSWORD (it may have been
// set on the host after the admin was first added), and an earlier lock from wrong tries is cleared.
// ADMIN_PASSWORD, when set, always becomes the admin's password (to recover a forgotten one).
const adminPw = process.env.ADMIN_PASSWORD
if (adminPw) {
  await db.query(`UPDATE app_user SET password_hash=$1, must_change_pw=false, failed_logins=0, locked_until=NULL WHERE company_id='marwa' AND id='u-admin'`, [await hashPassword(adminPw)])
  console.log('Admin password set from ADMIN_PASSWORD.')
} else {
  const r = await db.query(`UPDATE app_user SET password_hash=$1, failed_logins=0, locked_until=NULL WHERE company_id='marwa' AND id='u-admin' AND must_change_pw`, [await hashPassword(pw)])
  if (r.rowCount) console.log('Admin starting password follows SEED_PASSWORD (until the admin sets their own).')
}
await db.end()

