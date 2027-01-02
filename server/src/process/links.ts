import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { lookup as dnsLookup } from 'node:dns/promises'
import * as http from 'node:http'
import * as https from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { withCompany, withTx, type Db, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { badRequest, conflict, notFound, type Principal } from '../access.js'
import { openKey, sealKey } from '../ask.js'
import type { Override } from './model.js'

/* Workflow Studio, Phase 3 step 6 (23 Dec): links to outside systems. PROfixs tells another system that a document reached a step.
   It only sends: nothing an outside system answers changes anything in PROfixs.
   - Only to addresses an administrator saved, over https, on the public internet: never to this server or its own network.
   - Each message is signed with a key both sides know, so the other side can tell that it is from PROfixs.
   - The message is written with the action that made it, and sent after, so no database lock is held while the other side answers.
     A server that stops half way sends it again: the other side can tell by its id. */

const RETRY_MIN = [1, 5, 30, 120, 720]
const CLAIM_MIN = 5
const BATCH = 20
const WAIT_MS = 10_000

/* ---- where it may go ------------------------------------------------------------------------------------- */
const closed = new BlockList()
for (const [net, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) closed.addSubnet(net, n, 'ipv4')
const open6 = new BlockList(); open6.addSubnet('2000::', 3, 'ipv6')
for (const [net, n] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16]] as const) closed.addSubnet(net, n, 'ipv6')
/** An address on the public internet. IPv6 is let through only inside the range given out for it, and never one that wraps an IPv4 address. */
export const isPublic = (ip: string) => isIP(ip) === 4 ? !closed.check(ip, 'ipv4') : isIP(ip) === 6 && open6.check(ip, 'ipv6') && !closed.check(ip, 'ipv6')
/** The automated tests listen on this machine. Never on a hosted server, whatever is set there. */
const testing = () => process.env.PROFIX_LINKS_LOCAL === '1' && !process.env.RAILWAY_PUBLIC_DOMAIN && !process.env.RAILWAY_ENVIRONMENT
export const local = (u: URL) => testing() && u.protocol === 'http:' && u.hostname === '127.0.0.1'

export function checkAddress(raw: string): URL {
  let u: URL
  try { u = new URL(raw.trim()) } catch { throw badRequest('Enter the full address the other system gave you. It starts with https://') }
  if (local(u)) return u
  if (u.protocol !== 'https:') throw badRequest('The address must start with https://, so that nobody can read the message on its way.')
  if (u.username || u.password) throw badRequest('Leave the user name and password out of the address.')
  if (u.port && u.port !== '8443') throw badRequest('Leave the port number out of the address.')
  const host = u.hostname.replace(/\.$/, '').toLowerCase()
  if (isIP(host.replace(/^\[|\]$/g, '')) || !host.includes('.') || /\.(local|localhost|internal|lan|home|intranet|corp|test|invalid)$/.test(host)) throw badRequest('Use the public name of the other system, such as hooks.example.com. PROfixs does not send to its own network.')
  u.hash = ''
  return u
}

/* ---- sending one ------------------------------------------------------------------------------------------ */
export const signature = (key: string, at: number, body: string) => `t=${at},v1=${createHmac('sha256', key).update(`${at}.${body}`).digest('hex')}`
const WORDS: Record<string, string> = { ENOTFOUND: 'its address was not found', EAI_AGAIN: 'its address was not found', ECONNREFUSED: 'it refused the connection', ECONNRESET: 'it closed the connection', ETIMEDOUT: 'it did not answer' }

/** The addresses a name leads to, all of them public (or this machine, in the tests), fixed for one request: the one checked is the one used. Null: a private network. */
export async function pin(u: URL): Promise<LookupFunction | null> {
  let to = [{ address: '127.0.0.1', family: 4 }]
  if (!local(u)) {
    to = await dnsLookup(u.hostname, { all: true })
    if (!to.length || to.some(a => !isPublic(a.address))) return null
  }
  return ((_h, o, cb) => { if (o.all) (cb as unknown as (e: null, a: typeof to) => void)(null, to); else cb(null, to[0]!.address, to[0]!.family) }) as LookupFunction
}

/** Send it. Null when the other side took it; otherwise what went wrong, in words. What the other side answers is not kept. */
export async function post(url: string, key: string, id: string, body: string): Promise<string | null> {
  try {
    const u = checkAddress(url), at = Math.floor(Date.now() / 1000)
    const pinned = await pin(u)
    if (!pinned) return 'its address leads to a private network, where PROfixs does not send'
    return await new Promise<string | null>(done => {
      const req = (local(u) ? http : https).request(u, { method: 'POST', lookup: pinned, agent: false, signal: AbortSignal.timeout(WAIT_MS),
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'User-Agent': 'PROfixs', 'X-Profix-Id': id, 'X-Profix-Signature': signature(key, at, body) } }, res => {
        const s = res.statusCode ?? 0
        res.destroy()
        done(s >= 200 && s < 300 ? null : s >= 300 && s < 400 ? `it answered that it has moved to another address (${s}). Enter the new address` : s === 401 || s === 403 ? `it did not accept the message (${s}). Check the address and the key` : s === 404 || s === 410 ? `it does not know this address any more (${s})` : `it answered with an error (${s})`)
      })
      req.on('error', e => done(said(e)))
      req.end(body)
    })
  } catch (e) { return said(e) }
}
const said = (e: unknown) => { const x = e as Error & { code?: string }; return x.name === 'TimeoutError' || x.name === 'AbortError' ? 'it did not answer within 10 seconds' : WORDS[x.code ?? ''] ?? (/CERT|SSL|TLS/i.test(x.code ?? '') ? 'its security certificate is not valid' : 'the message could not be sent') }

/* ---- the links -------------------------------------------------------------------------------------------- */
interface LinkRow { id: string; name: string; host: string; url_enc: string; key_enc: string; details: boolean; active: boolean; updated_by: string | null }
export interface Link { id: string; name: string; host: string; details: boolean; active: boolean }
const shown = ({ id, name, host, details, active }: Link): Link => ({ id, name, host, details, active })
export const links = async (tx: Tx, companyId: string): Promise<Link[]> => (await tx.query<Link>('SELECT id, name, host, details, active FROM outside_link WHERE company_id=$1 ORDER BY name', [companyId])).rows
const load = async (tx: Tx, companyId: string, id: string, lock = false) => {
  const l = (await tx.query<LinkRow>(`SELECT * FROM outside_link WHERE company_id=$1 AND id=$2${lock ? ' FOR UPDATE' : ''}`, [companyId, id])).rows[0]
  if (!l) throw notFound('Link')
  return l
}
const usedBy = async (tx: Tx, companyId: string, id: string) => (await tx.query<{ definition: Override }>(`SELECT definition FROM process_version WHERE company_id=$1 AND status IN ('published','draft')`, [companyId])).rows.flatMap(v => v.definition?.automations ?? []).find(a => a.link === id)

/** Save one. The key is made here and given back once, when the link is new or a new key was asked for. */
export async function saveLink(tx: Tx, p: Principal, b: { id?: string; name: string; url: string; details: boolean; active: boolean; newKey: boolean }, ip?: string): Promise<{ link: Link; key?: string }> {
  const old = b.id ? await load(tx, p.companyId, b.id, true) : null
  if (!old && !b.url) throw badRequest('Enter the address the other system gave you.')
  if ((await tx.query('SELECT 1 FROM outside_link WHERE company_id=$1 AND lower(name)=lower($2) AND id <> $3', [p.companyId, b.name, b.id ?? ''])).rowCount) throw conflict('Another link already has this name.')
  const url = b.url ? checkAddress(b.url) : null, key = !old || b.newKey ? `pfx_${randomBytes(24).toString('base64url')}` : undefined, id = old?.id ?? randomUUID()
  const link: Link = { id, name: b.name, host: url?.host ?? old!.host, details: b.details, active: b.active }
  await tx.query(`INSERT INTO outside_link (company_id, id, name, host, url_enc, key_enc, details, active, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
    ON CONFLICT (company_id, id) DO UPDATE SET name=$3, host=$4, url_enc=$5, key_enc=$6, details=$7, active=$8, updated_by=$9, updated_at=now()`,
  [p.companyId, id, link.name, link.host, url ? sealKey(url.href) : old!.url_enc, key ? sealKey(key) : old!.key_enc, link.details, link.active, p.userId])
  // what happened while it was switched off is not sent afterwards
  if (old && !old.active && b.active) await tx.query(`UPDATE workflow_action a SET since=now() FROM process_version v WHERE v.company_id=a.company_id AND v.template_id=a.template_id AND v.status='published' AND a.company_id=$1
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(v.definition->'automations','[]'::jsonb)) x WHERE x->>'id'=a.action_id AND x->>'link'=$2)`, [p.companyId, id])
  await audit(tx, p, old ? 'update' : 'create', 'outside_link', id, old ? shown(old) : null, { ...link, ...(url && old ? { addressChanged: true } : {}), ...(key && old ? { newKey: true } : {}) }, ip)
  return { link, ...(key ? { key } : {}) }
}
export async function removeLink(tx: Tx, p: Principal, id: string, ip?: string) {
  const l = await load(tx, p.companyId, id, true), used = await usedBy(tx, p.companyId, id)
  if (used) throw conflict(`“${used.title}” sends to this link. Remove that first, or switch the link off.`)
  await tx.query(`UPDATE workflow_task SET status='failed', problem='Not sent: the link was removed.' WHERE company_id=$1 AND link_id=$2 AND status='sending'`, [p.companyId, id])
  await tx.query('DELETE FROM outside_link WHERE company_id=$1 AND id=$2', [p.companyId, id])
  await audit(tx, p, 'delete', 'outside_link', id, shown(l), null, ip)
  return { ok: true }
}
/** Send a message that says it is a test, and say at once what came of it. */
export async function testLink(db: Db, p: Principal, id: string, ip?: string): Promise<{ ok: boolean; problem?: string }> {
  const l = await withCompany(db, p.companyId, tx => load(tx, p.companyId, id)), url = openKey(l.url_enc), key = openKey(l.key_enc)
  const mid = randomUUID(), problem = url && key ? await post(url, key, mid, JSON.stringify({ id: mid, event: 'test', at: new Date().toISOString(), title: 'A test from PROfixs. Nothing happened to any document.' })) : LOST
  await withCompany(db, p.companyId, tx => audit(tx, p, 'test', 'outside_link', id, null, { name: l.name, result: problem ?? 'received' }, ip))
  return problem ? { ok: false, problem } : { ok: true }
}
const LOST = 'its address can no longer be read. Enter the address again and make a new key'

/* ---- what waits to be sent -------------------------------------------------------------------------------- */
interface Due { id: string; doc_no: string; title: string; message: object; attempts: number; name: string; url_enc: string | null; key_enc: string | null; active: boolean | null; updated_by: string | null }
/** Send what is due for one company, a few at the same time. */
export async function sendLinks(db: Db, companyId: string): Promise<{ sent: number; refused: number }> {
  const out = { sent: 0, refused: 0 }
  const due = await withCompany(db, companyId, async tx => (await tx.query<Due>(`WITH c AS (UPDATE workflow_task t SET attempts=t.attempts+1, next_try_at=now() + make_interval(mins => $2)
      WHERE t.company_id=$1 AND t.id IN (SELECT id FROM workflow_task WHERE company_id=$1 AND status='sending' AND next_try_at <= now() ORDER BY next_try_at, id LIMIT $3 FOR UPDATE SKIP LOCKED) RETURNING t.id, t.doc_no, t.title, t.message, t.attempts, t.link_id)
    SELECT c.id, c.doc_no, c.title, c.message, c.attempts, COALESCE(l.name, '') AS name, l.url_enc, l.key_enc, l.active, l.updated_by FROM c LEFT JOIN outside_link l ON l.company_id=$1 AND l.id=c.link_id`, [companyId, CLAIM_MIN, BATCH])).rows)
  const one = async (m: Due) => {
    const off = !m.url_enc ? 'the link was removed' : !m.active ? 'the link is switched off' : null, url = m.url_enc && openKey(m.url_enc), key = m.key_enc && openKey(m.key_enc)
    const problem = off ?? (url && key ? await post(url, key, m.id, JSON.stringify(m.message)) : LOST)
    const wait = off || problem === LOST ? undefined : RETRY_MIN[m.attempts - 1]
    await withCompany(db, companyId, async tx => {
      if (problem === null) { await tx.query(`UPDATE workflow_task SET status='sent', problem='', closed_at=now(), next_try_at=NULL WHERE company_id=$1 AND id=$2 AND status='sending'`, [companyId, m.id]); return }
      await tx.query(`UPDATE workflow_task SET status=$3, problem=$4, next_try_at=now() + make_interval(mins => $5) WHERE company_id=$1 AND id=$2 AND status='sending'`,
        [companyId, m.id, wait === undefined ? 'failed' : 'sending', `Not sent${m.name ? ` to ${m.name}` : ''}: ${problem}.`, wait ?? 0])
      // it was tried for half a day: whoever set the link up is told, once
      if (wait === undefined && !off) await tx.query(`INSERT INTO notification (company_id, user_id, event, doc_type, doc_id, doc_no, title, body) SELECT $1, u.id, 'link.failed', NULL, NULL, $3, $4, $5 FROM app_user u WHERE u.company_id=$1 AND u.id=$2 AND u.active`,
        [companyId, m.updated_by, m.doc_no, `${m.name} did not take a message`.slice(0, 200), `${m.doc_no} · ${m.title}. Open Workflow Studio, What PROfixs did, to try again.`])
    })
    if (problem === null) out.sent++; else out.refused++
  }
  for (let i = 0; i < due.length; i += 5) await Promise.all(due.slice(i, i + 5).map(one))
  return out
}
/** Every company with something to send now (the server's timer). One that is slow does not hold up another. */
export async function sendAllLinks(db: Db) {
  const ids = await withTx(db, async tx => (await tx.query<{ id: string }>('SELECT link_companies_due() AS id')).rows.map(r => r.id))
  for (let i = 0; i < ids.length; i += 5) await Promise.all(ids.slice(i, i + 5).map(id => sendLinks(db, id).catch(e => console.error(`messages to outside systems failed for ${id}:`, (e as Error).message))))
}
