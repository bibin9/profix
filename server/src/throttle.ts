/*
 * Sign-in throttling and API rate limits (security review 8 Dec: A1, A4, G1).
 *
 * Wrong passwords no longer lock the account (anyone could lock a colleague out by typing their email five times).
 * Instead each address that keeps failing is slowed down step by step, and after many failures in a short time it is
 * refused with 429 for a while. An account that keeps failing from many addresses is slowed too, but never locked.
 * Every signed-in session, and every address without one, has a request budget that refills each second.
 *
 * Kept in memory: one server process serves the API. Counters are small and expire on their own.
 */

const now = () => Date.now()

export const SIGN_IN = {
  windowMs: 15 * 60_000,
  /** wrong (or unfinished) sign-ins from one address in the window before it is refused for the rest of the window */
  maxFailures: Number(process.env.SIGNIN_MAX_FAILURES ?? 30),
  /** wrong sign-ins from one address answered at once; each one after that is answered more slowly */
  freeFailures: 5,
  /** wrong sign-ins on one account (from anywhere) before each further try on it waits */
  accountFreeFailures: 5,
  maxDelayMs: 8_000,
}

/**
 * Addresses that are never refused as a whole, such as an office whose staff all sign in from one public IP
 * (security retest A4): comma-separated in SIGNIN_TRUSTED_IPS. Wrong passwords from them still slow the account down.
 */
const trusted = () => new Set((process.env.SIGNIN_TRUSTED_IPS ?? '').split(',').map(x => x.trim()).filter(Boolean))
const isTrusted = (ip: string) => trusted().has(ip) || trusted().has(ip.replace(/^::ffff:/, ''))

interface Window { n: number; first: number }
const ipTries = new Map<string, Window>()
const accountFails = new Map<string, Window>()

function count(m: Map<string, Window>, key: string): number {
  const w = m.get(key)
  if (!w) return 0
  if (now() - w.first > SIGN_IN.windowMs) { m.delete(key); return 0 }
  return w.n
}
function bump(m: Map<string, Window>, key: string, by = 1) {
  const w = m.get(key)
  if (!w || now() - w.first > SIGN_IN.windowMs) { if (by > 0) m.set(key, { n: by, first: now() }) }
  else { w.n = Math.max(0, w.n + by); if (w.n === 0) m.delete(key) } // nothing left: the next failure starts a fresh window
  if (m.size > 50_000) for (const [k, v] of m) if (now() - v.first > SIGN_IN.windowMs) m.delete(k)
}
const step = (n: number, free: number) => n <= free ? 0 : Math.min(SIGN_IN.maxDelayMs, 250 * 2 ** (n - free - 1))

/**
 * Before checking a password. Every try counts against the address straight away (so a burst in parallel is cut off
 * too) and a right password gives its try back, so only wrong ones add up. Refused: seconds to wait. Otherwise how
 * long to wait first, when the account itself has been failing.
 */
export function signInGate(ip: string, account: string): { refuse: number } | { delayMs: number } {
  if (!isTrusted(ip) && count(ipTries, ip) >= SIGN_IN.maxFailures) {
    const w = ipTries.get(ip)!
    return { refuse: Math.max(1, Math.ceil((w.first + SIGN_IN.windowMs - now()) / 1000)) }
  }
  bump(ipTries, ip)
  return { delayMs: step(count(accountFails, account.toLowerCase()), SIGN_IN.accountFreeFailures - 1) }
}
/** A wrong password: how long to hold the answer back, longer for each further failure from the same address. */
export function signInFailed(ip: string, account: string): number {
  bump(accountFails, account.toLowerCase())
  return step(isTrusted(ip) ? count(accountFails, account.toLowerCase()) : count(ipTries, ip), SIGN_IN.freeFailures)
}
/** A right password: its try is given back, and the account's failures are cleared. */
export function signInOk(ip: string, account: string) { bump(ipTries, ip, -1); accountFails.delete(account.toLowerCase()) }
export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

/* ---------------- API request budget ---------------- */
export const API = {
  /** requests one session (or one address without a session) may have open at once; the app itself opens about 40
   *  when the books load, and a browser holds fewer still at a time */
  concurrent: Number(process.env.API_CONCURRENT ?? 64),
  /** a steady rate as well: this many at once, earned back at perSecond (a screen reload is about 40) */
  burst: Number(process.env.API_BURST ?? 1200),
  perSecond: Number(process.env.API_PER_SECOND ?? 40),
}
interface Bucket { tokens: number; at: number; open: number }
const buckets = new Map<string, Bucket>()
/** Start one request for this caller; false when too many are open at once or the budget is spent. Pair with endRequest. */
export function takeRequest(key: string): boolean {
  const t = now()
  let b = buckets.get(key)
  if (!b) { b = { tokens: API.burst, at: t, open: 0 }; buckets.set(key, b) }
  b.tokens = Math.min(API.burst, b.tokens + ((t - b.at) / 1000) * API.perSecond)
  b.at = t
  if (buckets.size > 50_000) for (const [k, v] of buckets) if (v.open === 0 && t - v.at > 600_000) buckets.delete(k)
  if (b.open >= API.concurrent || b.tokens < 1) return false
  b.tokens -= 1
  b.open++
  return true
}
export function endRequest(key: string) { const b = buckets.get(key); if (b && b.open > 0) b.open-- }

/** For tests: forget every counter. */
export function resetThrottles() { ipTries.clear(); accountFails.clear(); buckets.clear() }
