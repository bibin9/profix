import { getLang, listComma, t, tf, tRole } from './i18n'
import type { Setup, SimResult } from './process'

/* Workflow Studio in the language of the screen (24 Dec). The names of the flows, steps, events, conditions and starting roles
   come from the server in English, and the test of a document answers with English sentences. They are put into Arabic here, in
   one place, so every panel of the Studio shows the same words. On an English screen nothing is changed. Names the company
   typed (rules, groups, branches, people) stay as written. */

const WORDS = new Set(['label', 'help', 'locked', 'said', 'unit'])
function inWords(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(inWords)
  if (!x || typeof x !== 'object') return x
  return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, !WORDS.has(k) ? inWords(v) : typeof v === 'string' ? t(v)
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([m, s]) => [m, typeof s === 'string' ? t(s) : s])) : v]))
}
/** The setup with its built-in names in this language. `lang` only says when to do it again. */
export function setupInWords(s: Setup, lang: string): Setup {
  if (lang !== 'ar') return s
  return { ...s, catalog: inWords(s.catalog) as Setup['catalog'], roles: s.roles.map(r => ({ ...r, name: tRole(r.name) })) }
}

/** The answer of a test, the same way. */
export const resultInWords = (r: SimResult): SimResult => getLang() === 'ar' ? inWords(r) as SimResult : r

/** Someone who approves, as the server names them: a role, a position, a group or a person. */
export function whoName(s: string): string {
  const alone = /^(.+) \((.+) cannot approve this one\)$/.exec(s)
  if (alone) return tf('{who} ({named} cannot approve this one)', { who: whoName(alone[1]!), named: whoName(alone[2]!) })
  const m = /^(.+) \(not set: the Owner decides\)$/.exec(s)
  return m ? tf('{who} (not set: the Owner decides)', { who: whoName(m[1]!) }) : tRole(t(s))
}
/** Where a setting came from: the company, a branch or a department. */
export function sourceName(s: string): string {
  const m = /^(Branch|Department) (.+)$/.exec(s)
  return m ? `${t(m[1]!)} ${m[2]}` : t(s)
}

/** "after 4 working h, then every 2 working h" and "after 8 h to Owner". */
export function lateText(s: string): string {
  const m = /^after ([\d.]+) (working h|h)(?:, then every ([\d.]+) (?:working h|h))?(?: to (.+))?$/.exec(s)
  if (!m) return s
  const work = m[2] === 'working h', n = m[1]!
  if (m[3]) return tf(work ? 'after {n} working h, then every {m} working h' : 'after {n} h, then every {m} h', { n, m: m[3] })
  if (m[4]) return tf(work ? 'after {n} working h to {who}' : 'after {n} h to {who}', { n, who: whoName(m[4]) })
  return tf(work ? 'after {n} working h' : 'after {n} h', { n })
}

/** What a value is compared with, as the server writes it, and its English template here. */
const IS: Record<string, string> = { above: '{what} {value} is above {limit}', 'at least': '{what} {value} is at least {limit}', below: '{what} {value} is below {limit}', 'up to': '{what} {value} is up to {limit}' }
const VALUE = '((?:AED )?-?[\\d,.]+(?:%| days)?)'
const COMPARED = new RegExp(`^(.+?) ${VALUE} is (above|at least|below|up to) ${VALUE}$`), RANGE = new RegExp(`^(.+?) ${VALUE} is from ${VALUE} to ${VALUE}$`)
const days = (v: string) => { const m = /^(.+) days$/.exec(v); return m ? tf('{n} days', { n: m[1]! }) : v }
const what = (s: string) => {
  const m = /^the total (of today|over (\d+) days)(?: \((\d+) documents, this one included\))?$/.exec(s)
  if (!m) return t(s)
  return (m[2] ? tf('the total over {n} days', { n: m[2] }) : t('the total of today')) + (m[3] ? ` ${tf('({n} documents, this one included)', { n: m[3] })}` : '')
}
/** Why a document needs approval, or why a step may be left out. A sentence with no Arabic here is shown as it came. */
export function reasonText(s: string): string {
  if (getLang() !== 'ar' || !s) return s
  const whole = t(s)
  if (whole !== s) return whole
  // what changed on a customer, supplier or item: one or more of a fixed list
  const parts = s.split(' and ')
  if (parts.length > 1 && parts.every(x => t(x) !== x)) return parts.map(x => t(x)).join(t(' and '))
  let m = COMPARED.exec(s)
  if (m) return tf(IS[m[3]!]!, { what: what(m[1]!), value: days(m[2]!), limit: days(m[4]!) })
  m = RANGE.exec(s)
  if (m) return tf('{what} {value} is from {from} to {to}', { what: what(m[1]!), value: days(m[2]!), from: days(m[3]!), to: days(m[4]!) })
  m = /^(.+) is not known$/.exec(s)
  if (m) return tf('{what} is not known', { what: what(m[1]!) })
  m = /^includes (.+) items$/.exec(s)
  if (m) return tf('includes {list} items', { list: m[1]! })
  m = /^(.+?) is not (.+)$/.exec(s)
  if (m && t(m[1]!) !== m[1]) return tf('{what} is not {value}', { what: t(m[1]!), value: m[2]!.split(' or ').map(whoName).join(t(' or ')) })
  // "warehouse Dubai Main", "branch Al Ain": the longest name of a condition that the sentence starts with
  const at = LISTED.find(x => s.startsWith(`${x} `))
  if (at) return `${t(at)} ${s.slice(at.length + 1).split(', ').map(whoName).join(listComma())}`
  return s
}
const LISTED = ['department of the person sending it', 'department of the employee', 'role of the person sending it', 'customer or supplier', 'customer group', 'item category', 'type of leave', 'warehouse', 'currency', 'branch']

/** What to look at in a tested document. */
export function warnText(s: string): string {
  let m = /^Nobody in (.+) can do this step\. Give someone the right to do it, or access to the branch\.$/.exec(s)
  if (m) return tf('Nobody in {branch} can do this step. Give someone the right to do it, or access to the branch.', { branch: m[1] === 'this branch' ? t('this branch') : m[1]! })
  m = /^Level (\d+): (.+) would approve their own document, because nobody else can\.$/.exec(s)
  if (m) return tf('Level {n}: {who} would approve their own document, because nobody else can.', { n: m[1]!, who: m[2] === 'the sender' ? t('the sender') : m[2]! })
  m = /^Level (\d+) goes to the Owner, because nobody else can approve it here\. Set the position under Approvers, or give the approver access to the branch\.$/.exec(s)
  if (m) return tf('Level {n} goes to the Owner, because nobody else can approve it here. Set the position under Approvers, or give the approver access to the branch.', { n: m[1]! })
  return s
}

/** Words that mean something else elsewhere in the app, where their Arabic is another word ("On" a date, "Made" in a factory). */
export const onWord = () => getLang() === 'ar' ? 'مفعّلة' : 'On'
export const madeWord = () => getLang() === 'ar' ? 'أُنشئت' : 'Made'
