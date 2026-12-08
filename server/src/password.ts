import { randomBytes, scrypt as scryptCb, timingSafeEqual, createHash } from 'node:crypto'
import { promisify } from 'node:util'

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number, opts: object) => Promise<Buffer>
const PARAMS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }

/** scrypt hash stored as scrypt$N$r$p$salt$hash (base64). */
export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16)
  const key = await scrypt(pw, salt, 32, PARAMS)
  return ['scrypt', PARAMS.N, PARAMS.r, PARAMS.p, salt.toString('base64'), key.toString('base64')].join('$')
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [alg, N, r, p, salt, hash] = stored.split('$')
  if (alg !== 'scrypt' || !salt || !hash) return false
  const expected = Buffer.from(hash, 'base64')
  const key = await scrypt(pw, Buffer.from(salt, 'base64'), expected.length, { N: Number(N), r: Number(r), p: Number(p), maxmem: PARAMS.maxmem })
  return key.length === expected.length && timingSafeEqual(key, expected)
}

/** The longest password taken: longer ones are refused before any hashing, so a huge one costs nothing (security review A13). */
export const MAX_PASSWORD = 200

// words that, with a few digits added, make the passwords tried first by anyone guessing (security review A10)
const COMMON = ['password', 'passw0rd', 'qwerty', 'qwertyuiop', 'asdfgh', 'zxcvbn', 'abc', 'abcd', 'abcdef', 'letmein', 'welcome', 'admin',
  'administrator', 'profix', 'login', 'changeme', 'secret', 'iloveyou', 'monkey', 'dragon', 'football', 'summer', 'winter', 'spring',
  'autumn', 'dubai', 'uae', 'emirates', 'test', 'user', 'default', 'master', 'company', 'trading', 'account', 'pass']

/** At least 10 characters with a letter and a digit. Returns the problem, or null when fine. */
export function passwordProblem(pw: string): string | null {
  if (pw.length < 10) return 'Use at least 10 characters.'
  if (pw.length > MAX_PASSWORD) return `Use at most ${MAX_PASSWORD} characters.`
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Use letters and at least one number.'
  return null
}

/**
 * The same, and not a common word or one repeated letter with digits around it: for a password a person picks on a
 * screen. Passwords set at deploy (ADMIN_PASSWORD, SEED_PASSWORD) take only the rule above, so a deploy never stops on it.
 */
export function chosenPasswordProblem(pw: string, names: (string | null | undefined)[] = []): string | null {
  const basic = passwordProblem(pw)
  if (basic) return basic
  const letters = pw.toLowerCase().replace(/[^a-z]/g, '')
  // the company's or the person's own name with digits added, such as Marwacoast2026 (security retest A10)
  const words = names.flatMap(n => String(n ?? '').toLowerCase().split(/@/)[0]!.split(/[^a-z]+/)).filter(w => w.length >= 3)
  if (words.length) {
    let rest = letters
    for (const w of [...new Set(words)].sort((a, b) => b.length - a.length)) rest = rest.split(w).join('')
    if (rest.length <= 2 && rest.length < letters.length) return 'Do not use the company\'s or your own name in the password. Use a few other words or a phrase.'
  }
  if (/^(.)\1*$/.test(letters)) return 'That password is too easy to guess. Use a few words or a phrase.'
  if (COMMON.some(w => letters.startsWith(w) && letters.length - w.length <= 2)) return 'That password is too easy to guess. Use a few words or a phrase.'
  return null
}

export function newToken(): string { return randomBytes(32).toString('base64url') }
export function sha256(s: string): string { return createHash('sha256').update(s).digest('hex') }
