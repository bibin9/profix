import * as http from 'node:http'
import * as https from 'node:https'
import { checkAddress, local, pin } from './process/links.js'

/* One call to the e-invoicing provider's web API (25 Dec). The same rules as the links to outside systems: https only, never to
   this server or its own network, and the address that was checked is the one used. A redirect is not followed, because the key
   goes with every call. */
const WAIT_MS = 20_000
const MAX_BYTES = 12 * 1024 * 1024

export interface Reply { status: number; text: string }
/** No usable answer: the document was not decided, so it can be tried again. The message is shown to Finance. */
export class NoAnswer extends Error {}

const WORDS: Record<string, string> = { ENOTFOUND: 'The provider\'s address was not found.', EAI_AGAIN: 'The provider\'s address was not found.', ECONNREFUSED: 'The provider refused the connection.', ECONNRESET: 'The provider closed the connection.', ETIMEDOUT: 'The provider did not answer.' }
const said = (e: unknown) => {
  if (e instanceof NoAnswer) return e
  const x = e as Error & { code?: string }
  return new NoAnswer(x.name === 'TimeoutError' || x.name === 'AbortError' ? 'The provider did not answer within 20 seconds.' : WORDS[x.code ?? ''] ?? (/CERT|SSL|TLS/i.test(x.code ?? '') ? 'The provider\'s security certificate is not valid.' : 'The provider could not be reached.'))
}

export async function call(url: string, o: { method: 'GET' | 'POST'; headers?: Record<string, string>; body?: string }): Promise<Reply> {
  const u = checkAddress(url)
  try {
    const lookup = await pin(u)
    if (!lookup) throw new NoAnswer('The provider\'s address leads to a private network, where PROfixs does not send.')
    return await new Promise<Reply>((done, fail) => {
      const req = (local(u) ? http : https).request(u, { method: o.method, lookup, agent: false, signal: AbortSignal.timeout(WAIT_MS),
        headers: { Accept: 'application/json, application/xml;q=0.9', 'User-Agent': 'PROfixs', ...o.headers, ...(o.body === undefined ? {} : { 'Content-Length': String(Buffer.byteLength(o.body)) }) } }, res => {
        const parts: Buffer[] = []
        let size = 0
        res.on('data', (b: Buffer) => { size += b.length; if (size > MAX_BYTES) { res.destroy(); fail(new NoAnswer('The provider\'s answer is too large.')) } else parts.push(b) })
        res.on('end', () => done({ status: res.statusCode ?? 0, text: Buffer.concat(parts).toString('utf8') }))
        res.on('error', fail)
      })
      req.on('error', fail)
      req.end(o.body)
    })
  } catch (e) { throw said(e) }
}
