import type { FastifyInstance } from 'fastify'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

/** The settings file of the public pages (step 6): prices, contact and the words not decided yet. */
export const PUBLIC_SITE_FILE = fileURLToPath(new URL('../../config/public-site.json', import.meta.url))

/*
 * The public pages under /site read their settings here (step 6, PR 1 of 4). No session is needed or read, nothing is
 * written, and the database is never asked: the answer is the settings file exactly as saved, read again on every request,
 * so the owner can change a price or a word by editing the file, with no code change and no restart. Only GET (and the
 * HEAD that comes with it) is answered; any other method finds no route (404).
 */
export async function publicSiteRoutes(app: FastifyInstance, opts: { file?: string }) {
  const file = opts.file ?? process.env.PUBLIC_SITE_FILE ?? PUBLIC_SITE_FILE
  app.get('/public/site', async (_req, reply) => {
    let text: string
    try {
      text = await readFile(file, 'utf8')
      JSON.parse(text)
    } catch {
      return reply.status(503).header('cache-control', 'no-store').send({ error: 'unavailable', message: 'The site settings cannot be read just now.' })
    }
    // re-checked by the browser each time, so an edit shows on the next visit
    return reply.header('cache-control', 'no-cache').type('application/json; charset=utf-8').send(text)
  })
}
