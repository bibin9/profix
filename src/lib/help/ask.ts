/** Answers a question typed in plain words from the help that is already in the app (28 Dec). Nothing is sent anywhere and
 *  nothing is made up: an answer is always a piece of the manual (a FAQ, the steps of a screen or a workflow, a field, a
 *  word of the glossary), so it is right for as long as the manual is, and new help is answered from without more work.
 *  It copes with everyday words (vendor, bill, stock take), word endings, small typing mistakes and Arabic. */
import { FAQ, type Faq } from './faq'
import { SCREEN_HELP } from './screens'
import { WORKFLOWS, type Click, type Workflow } from './workflows'
import { GLOSSARY } from './basics'
import { FIELD_HELP } from './fields'

export type AnswerKind = 'faq' | 'steps' | 'word' | 'field'
export interface Answer { id: string; kind: AnswerKind; title: string; text?: string; clicks?: Click[]; /** where it is done */ screen?: string; /** the whole workflow it belongs to */ flow?: string }
interface Doc { a: Answer; f: Map<string, number>; title: Set<string> }

/** Words that say the same thing here; the first one stands for them all. Two-word forms are put together first. */
const SAME: string[][] = [
  ['make', 'create', 'add', 'new', 'raise', 'prepare', 'generate', 'enter', 'register', 'record', 'insert', 'start', 'book'], ['supplier', 'vendor', 'seller'], ['customer', 'client', 'buyer', 'debtor'], ['item', 'product', 'sku', 'article'],
  ['delete', 'remove', 'cancel', 'erase', 'void'], ['edit', 'change', 'modify', 'correct', 'amend', 'fix', 'update', 'alter'], ['employee', 'staff', 'worker'], ['payroll', 'salary', 'wage'], ['quotation', 'quote', 'offer', 'proposal'],
  ['warehouse', 'store', 'godown', 'location'], ['approve', 'approval', 'approver', 'authorise', 'authorize'], ['purchaseorder', 'po'], ['salesorder', 'so'], ['goodsreceipt', 'grn'], ['deliverynote', 'dn'], ['cheque', 'check', 'pdc'],
  ['whatsapp', 'whatsap'], ['send', 'share', 'mail', 'email'], ['pay', 'payment', 'paid', 'settle'], ['receive', 'receipt', 'received', 'arrive'], ['return', 'refund'], ['permission', 'access', 'right', 'role'], ['report', 'mis'],
  ['branch', 'outlet'], ['excel', 'spreadsheet', 'csv', 'xlsx'], ['find', 'search', 'locate', 'missing', 'disappear'], ['carton', 'ctn', 'box', 'pack', 'packet'], ['colour', 'color'], ['count', 'stocktake'], ['damage', 'broken', 'scrap', 'writeoff'],
  ['transfer', 'move', 'shift'], ['price', 'rate'], ['vat', 'tax'], ['bill', 'billing'], ['deliver', 'delivery', 'dispatch', 'ship'], ['user', 'login'], ['leave', 'vacation', 'holiday'], ['password', 'passcode'],
]
const TO = new Map(SAME.flatMap(g => g.map(w => [w, g[0]!] as const)))
const PAIRS: [RegExp, string][] = [
  [/\bpurchase orders?\b/g, 'purchaseorder'], [/\bsales? orders?\b/g, 'salesorder'], [/\bgoods receipts?\b/g, 'goodsreceipt'], [/\bdelivery notes?\b/g, 'deliverynote'], [/\bstock takes?\b/g, 'stocktake'], [/\bwrite[ -]?offs?\b/g, 'writeoff'],
  [/\be-?mail\b/g, 'email'], [/\bpost[- ]dated cheques?\b/g, 'cheque'], [/\bsign ?in\b|\blog ?in\b/g, 'login'],
]
/** Words of a question that say nothing about what is asked. */
const STOP = new Set(('a an the i we you he she it they me my our your us is are am was were be been do does did done can could should would will shall may might must have has had to of in on at for from by with and or if so as that this these those there here '
  + 'how what where when why who which whom please help want need tell show know get let any some about into out up not no yes cannot cant dont doesnt isnt wont im ive ok hi hello app application system software profix screen page way step steps process option able try trying').split(' '))
const STOP_AR = new Set('كيف ما ماذا أين متى لماذا من هل في على إلى الى عن مع هذا هذه ذلك التي الذي أن ان أريد اريد يمكن يمكنني أنا انا لا لم و أو او ثم'.split(' '))

const stemOnce = (w: string) => {
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y'
  if (w.length > 5 && w.endsWith('ing')) { const b = w.slice(0, -3); return b.at(-1) === b.at(-2) && !/[sl]$/.test(b) ? b.slice(0, -1) : b }
  if (w.length > 4 && w.endsWith('ed')) { const b = w.slice(0, -2); return b.at(-1) === b.at(-2) && !/[sl]$/.test(b) ? b.slice(0, -1) : b }
  if (w.length > 4 && /(ches|shes|sses|xes)$/.test(w)) return w.slice(0, -2)
  if (w.length > 3 && w.endsWith('s') && !/(ss|us|is)$/.test(w)) return w.slice(0, -1)
  return w
}
const AR = /[\u0600-\u06FF]/
const stemAr = (w: string) => { const x = w.replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة$/, 'ه').replace(/ى$/, 'ي').replace(/^(وال|بال|كال|فال|لل|ال|ل(?=.{4}))(?=.{3})/, ''); return x.replace(/(?<=.{3})(ات|ون|ين)$/, '') }
/** One word as it is compared: its plain form, and the word that stands for its meaning. An "e" lost with -ing or -ed is ignored. */
const base = (w: string): string => {
  if (AR.test(w)) return stemAr(w)
  if (TO.has(w)) return TO.get(w)!
  const s = stemOnce(w)
  return TO.get(s) ?? TO.get(s + 'e') ?? s.replace(/(?<=.{3})e$/, '')
}
/** The words of a text that matter, as they are compared. */
export function words(text: string): string[] {
  let s = text.toLowerCase().replace(/[’']/g, '')
  for (const [re, to] of PAIRS) s = s.replace(re, to)
  return (s.match(/[\p{L}\p{N}\p{M}]+/gu) ?? []).filter(w => w.length > 1 && !/^\d+$/.test(w) && !STOP.has(w) && !STOP.has(stemOnce(w)) && !STOP_AR.has(w)).map(base)
}

/** Typed wrongly by one letter (two in a long word)? Two letters swapped count as one. */
function near(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false
  let prev2: number[] = [], prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2]! + 1)
      row.push(v)
    }
    prev2 = prev; prev = row
  }
  return prev[b.length]! <= max
}

/** The steps a FAQ points to. */
export function faqClicks(f: Faq): { clicks?: Click[]; screen?: string; flow?: string } {
  if (f.any) { const { clicks, flow } = faqClicks({ ...f, any: undefined }); return { clicks, flow } }
  if (!f.from) return { screen: f.screen }
  const i = f.from.indexOf('#'), at = f.from.slice(0, i), title = f.from.slice(i + 1)
  if (at.startsWith('flow:')) { const w = WORKFLOWS.find(x => x.id === at.slice(5)), s = w?.steps.find(x => x.title === title); return { clicks: s?.clicks, screen: f.screen ?? s?.screen, flow: w?.id } }
  const key = at.slice('screen:'.length)
  return { clicks: SCREEN_HELP[key]?.steps.find(x => x.title === title)?.clicks, screen: f.screen ?? key }
}
export const faqAnswer = (f: Faq): Answer => ({ id: `faq:${f.id}`, kind: 'faq', title: f.q, text: f.a, ...faqClicks(f) })

export interface AskScope { /** the name of a screen, as the menu shows it */ label: (key: string) => string; /** is the screen part of this company's app? */ on: (key: string) => boolean; flowOn: (w: Workflow) => boolean; /** the words in the user's language */ tr?: (s: string) => string }
export interface AskIndex { docs: Doc[]; df: Map<string, number>; vocab: string[]; avg: number }

const clicksText = (c?: Click[]) => (c ?? []).map(x => `${x.do} ${x.see ?? ''}`).join(' ')

/** Everything the company's own screens can be answered from, with how much each word counts in it. */
export function buildAsk(scope: AskScope): AskIndex {
  const tr = scope.tr ?? ((s: string) => s)
  const both = (s: string) => { const x = tr(s); return x === s ? s : `${s} ${x}` }
  const docs: Doc[] = []
  const put = (a: Answer, parts: [string, number][]) => {
    const f = new Map<string, number>()
    for (const [text, w] of parts) for (const x of words(text)) f.set(x, (f.get(x) ?? 0) + w)
    docs.push({ a, f, title: new Set(words(both(a.title))) })
  }
  for (const q of FAQ) {
    const a = faqAnswer(q)
    if (a.screen && !scope.on(a.screen)) continue
    put(a, [[both(q.q), 5], [(q.also ?? []).join(' '), 3], [both(q.a), 1.5], [clicksText(a.clicks), .3]])
  }
  // steps that every list or every report has, word for word, are answered once, by a FAQ
  const same = new Map<string, number>()
  for (const h of Object.values(SCREEN_HELP)) for (const s of h.steps) same.set(s.title, (same.get(s.title) ?? 0) + 1)
  for (const [key, h] of Object.entries(SCREEN_HELP)) {
    if (!scope.on(key)) continue
    const name = scope.label(key)
    put({ id: `screen:${key}`, kind: 'steps', title: name, text: h.purpose, screen: key, clicks: h.steps.length === 1 || (same.get(h.steps[0]?.title ?? '') ?? 0) <= 3 ? h.steps[0]?.clicks : undefined }, [[both(name), 4], [both(h.purpose), 1.5], [(h.tips ?? []).concat(h.mistakes ?? []).join(' '), .6]])
    for (const s of h.steps) if ((same.get(s.title) ?? 0) <= 3) put({ id: `how:${key}:${s.title}`, kind: 'steps', title: s.title, screen: key, clicks: s.clicks }, [[both(s.title), 4], [both(name), 2.5], [clicksText(s.clicks), .5]])
  }
  for (const w of WORKFLOWS) if (scope.flowOn(w)) for (const s of w.steps) if (scope.on(s.screen)) put({ id: `flow:${w.id}:${s.title}`, kind: 'steps', title: s.title, screen: s.screen, clicks: s.clicks, flow: w.id }, [[both(s.title), 4], [both(w.title), 2.5], [clicksText(s.clicks), .5]])
  for (const g of GLOSSARY) put({ id: `word:${g.term}`, kind: 'word', title: g.term, text: g.meaning }, [[both(g.term), 5], [both(g.meaning), .8]])
  for (const [key, text] of Object.entries(FIELD_HELP)) { const name = key.replace(/-/g, ' '); put({ id: `field:${key}`, kind: 'field', title: name[0]!.toUpperCase() + name.slice(1), text }, [[name, 4], [both(text), .6]]) }
  const df = new Map<string, number>()
  for (const d of docs) for (const x of d.f.keys()) df.set(x, (df.get(x) ?? 0) + 1)
  return { docs, df, vocab: [...df.keys()], avg: docs.reduce((n, d) => n + [...d.f.values()].reduce((a, b) => a + b, 0), 0) / Math.max(1, docs.length) }
}

/** The same, read only when it is first needed. */
export function askLater(scope: AskScope): () => AskIndex { let made: AskIndex | undefined; return () => (made ??= buildAsk(scope)) }

/** The best answers first. here: the screen the user is on, which counts a little. Empty when the help says nothing about it. */
export function ask(ix: AskIndex, question: string, here?: string, max = 5): Answer[] {
  const said = [...new Set(words(question))]
  const N = ix.docs.length, idf = (w: string) => Math.log(1 + (N - (ix.df.get(w) ?? 0) + .5) / ((ix.df.get(w) ?? 0) + .5))
  // a word the help does not know: the nearest one it does know, or else it stays unanswered and counts against every answer
  const terms = said.map(w => {
    if (ix.df.has(w) || w.length < 4 || AR.test(w)) return { w, ok: ix.df.has(w) }
    // the everyday words come first: "creat" is create, and so make
    const said = [...TO.keys()].find(k => k.length > 3 && k[0] === w[0] && near(w, k.replace(/e$/, ''), w.length > 7 ? 2 : 1) && ix.df.has(base(k)))
    if (said) return { w: base(said), ok: true }
    const close = ix.vocab.filter(v => v.length > 3 && near(w, v, w.length > 7 ? 2 : 1)).sort((a, b) => Number(b[0] === w[0]) - Number(a[0] === w[0]) || ix.df.get(b)! - ix.df.get(a)!)[0]
    return close ? { w: close, ok: true } : { w, ok: false }
  })
  if (!terms.some(x => x.ok)) return []
  // a rare word (a place, a name) counts for no more than an ordinary one does when we ask how much of the question is answered
  const weight = (x: { w: string; ok: boolean }) => x.ok ? Math.min(4.5, idf(x.w)) : 4.5
  const all = terms.reduce((n, x) => n + weight(x), 0)
  const meaning = /^\s*(what('?s| is| are| does| do)\b(?!.*\b(do i do|to do|should i do|difference)\b)|meaning|define)|\bmeans?\b|^\s*(ما هو|ما هي|ما معنى)/i.test(question)
  const short = said.length <= 1
  const scored = ix.docs.map(d => {
    const len = [...d.f.values()].reduce((a, b) => a + b, 0)
    let s = 0, found = 0, inTitle = 0
    for (const x of terms) {
      const f = d.f.get(x.w); if (!f) continue
      s += idf(x.w) * (f * 2.2) / (f + 1.2 * (.45 + .55 * len / ix.avg)); found += weight(x)
      if (d.title.has(x.w)) inTitle++
    }
    const cover = found / all
    s *= .35 + .65 * cover
    if (d.title.size) s *= 1 + .5 * (inTitle / d.title.size)
    const k = d.a.kind
    if (k === 'faq') s *= meaning ? 1 : 1.3
    if (!short && d.a.id.startsWith('screen:')) s *= .8 // what a screen is for, when more was asked than its name
    if (k === 'word') s *= meaning ? 1.6 : .55
    if (k === 'field') s *= meaning ? 1.2 : .4
    if (here && d.a.screen === here) s *= 1.12
    return { d, s, cover }
  }).filter(x => x.cover > (short ? .99 : .5)).sort((a, b) => b.s - a.s)
  const out: Answer[] = [], seen = new Set<string>()
  for (const { d, s } of scored) {
    if (out.length >= max || s < scored[0]!.s * .35) break
    // the same steps reached two ways (a FAQ and the screen it points to) are one answer
    const same = d.a.clicks ? clicksText(d.a.clicks) : `${d.a.kind}${d.a.title}`
    if (seen.has(same) || out.some(o => o.title.toLowerCase() === d.a.title.toLowerCase())) continue
    seen.add(same); out.push(d.a)
  }
  return out
}

/** The questions people ask on a screen: the ones answered there first (at most three), then those true of any document,
 *  then the workflows it is part of and the rest of its module. */
export function faqsFor(key: string, opens: (key: string) => boolean, max = 4): Faq[] {
  const mod = key.split(':')[0], usual = ['save-submit', 'no-button', 'wrong-posted', 'find-draft']
  const of = FAQ.filter(f => { const s = faqClicks(f).screen; return !s || opens(s) })
  const own = of.filter(f => faqClicks(f).screen === key).slice(0, max - 1)
  const any = usual.map(id => of.find(f => f.id === id)).filter(f => !!f)
  const near = of.filter(f => { const { screen, flow } = faqClicks(f); return !!screen && (screen.split(':')[0] === mod || !!WORKFLOWS.find(w => w.id === flow)?.steps.some(x => x.screen === key)) })
  return [...new Set([...own, ...any.slice(0, 1), ...near, ...any])].slice(0, max)
}
