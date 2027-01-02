/**
 * While a system backup is being restored, nobody may read or write the books: every API call answers 503 (app.ts) and every
 * transaction of the application, those of the timers too, is refused (db.ts). Kept in memory: a restart ends it, and a
 * restore that was cut off by one is undone by the database.
 */
export const maintenance = { on: false }
export const MAINTENANCE_MESSAGE = 'PROfixs is being restored from a backup. Try again in a few minutes.'
