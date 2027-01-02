import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readTally } from '../src/tally.js'
import { askOpening, composeOpening, otherDay, yearStart } from '../src/tallyOpening.js'
import { xml, L } from './fixtures/tallyRealCompany.js'
import { tallyLive } from './fixtures/tallyLive.js'

/* The opening balances read live must be the same as the ones a file export of the same day holds. */
const ON = '2026-12-31'
const store = (n: string) => `<TALLYMESSAGE><GODOWN NAME="${n}"/></TALLYMESSAGE>`
const lot = (g: string, b: string, q: string, v: string, x = '') => `<BATCHALLOCATIONS.LIST><GODOWNNAME>${g}</GODOWNNAME><BATCHNAME>${b}</BATCHNAME><OPENINGBALANCE>${q}</OPENINGBALANCE><OPENINGVALUE>${v}</OPENINGVALUE>${x}</BATCHALLOCATIONS.LIST>`
const MORE = store('Sharjah Store') + L('Profit &amp; Loss A/c', 'Primary', '1200.00')
  + `<TALLYMESSAGE><STOCKITEM NAME="Cement &amp; Grout"><PARENT>Primary</PARENT><BASEUNITS>Nos</BASEUNITS>${lot('Main Location', 'Primary Batch', ' 60 Nos', '-600.00')}${lot('Sharjah Store', 'Primary Batch', ' 15 Nos', '-180.00')}</STOCKITEM></TALLYMESSAGE>`
  + `<TALLYMESSAGE><STOCKITEM NAME="Sealant"><PARENT>Primary</PARENT><BASEUNITS>Nos</BASEUNITS><ISBATCHWISEON>Yes</ISBATCHWISEON>${lot('Main Location', 'S1', ' 20 Nos', '-200.00', '<EXPIRYPERIOD>31-Mar-2028</EXPIRYPERIOD>')}${lot('Sharjah Store', 'S2', ' 5 Nos', '-50.00', '<EXPIRYPERIOD>30-Jun-2028</EXPIRYPERIOD>')}</STOCKITEM></TALLYMESSAGE>`
const FILE = xml('Real LLC', MORE), want = readTally(FILE)
const sorted = (f: ReturnType<typeof readTally>) => ({ ...f, godowns: [...f.godowns].sort() })

test('the balances read live equal the ones in a file export of the same day', () => {
  const t = tallyLive(FILE, ON)
  const made = composeOpening(t.masters, t.answers, new Map(), ON)
  assert.deepEqual(made.asks, []); assert.deepEqual(made.notes, [])
  assert.deepEqual(sorted({ ...made.file, company: want.company }), sorted(want))
})

test('stock Tally gives as of now: those items are asked for one by one, for the day', () => {
  const t = tallyLive(FILE, ON, { now: (i, q) => (i === 'Cement & Grout' || i === 'Sealant' ? ' 3 Nos' : q) })
  const one = composeOpening(t.masters, t.answers, new Map(), ON)
  assert.deepEqual(one.asks.sort(), ['Cement & Grout', 'Sealant'])
  // the same when the masters list no godowns: the ones the stock names count
  assert.deepEqual(composeOpening(t.masters.replace(/<GODOWN [^>]*>.*?<\/GODOWN>/g, ''), t.answers, new Map(), ON).asks.sort(), ['Cement & Grout', 'Sealant'])
  const two = composeOpening(t.masters, t.answers, new Map(one.asks.map(i => [i, t.query(i)])), ON)
  assert.deepEqual(two.asks, []); assert.deepEqual(two.notes, [])
  const of = (n: string) => two.file.items.find(i => i.name === n)!
  assert.deepEqual(of('Cement & Grout').lots.map(l => [l.godown, l.qty]), [['Main Location', 60], ['Sharjah Store', 15]])
  assert.equal(of('Cement & Grout').lots.reduce((s, l) => s + l.value, 0), 780, 'the value of the day is kept')
  assert.deepEqual(of('Sealant').lots.map(l => [l.godown, l.batch, l.qty, l.expiry]), [['Main Location', 'S1', 20, '2028-03-31'], ['Sharjah Store', 'S2', 5, '2028-06-30']])
})

test('a godown Tally does not name: the whole quantity still comes, and the screen says so', () => {
  const t = tallyLive(FILE, ON, { batches: false })
  const one = composeOpening(t.masters, t.answers, new Map(), ON)
  assert.ok(one.asks.includes('Marble Slab'), 'two godowns, so every item is asked')
  const two = composeOpening(t.masters, t.answers, new Map(one.asks.map(i => [i, '<ENVELOPE></ENVELOPE>'])), ON)
  assert.equal(two.asks.length, 0); assert.ok(two.notes.some(n => n.startsWith('Cement & Grout: Tally did not say which godown')))
  assert.equal(two.file.items.find(i => i.name === 'Cement & Grout')!.lots[0]!.qty, 75)
  // one godown and no batches: nothing to ask
  const f = xml('One Store LLC'), s = tallyLive(f, ON, { batches: false }), m = composeOpening(s.masters, s.answers, new Map(), ON)
  assert.ok(!m.asks.includes('Marble Slab')); assert.ok(m.asks.includes('Epoxy'), 'batches are asked'); assert.equal(m.file.items.find(i => i.name === 'Hinges')!.lots[0]!.qty, 126)
})

test('the questions only export, name the day, and count income from the start of the financial year', () => {
  for (const a of [{ part: 'ledgers' }, { part: 'bills' }, { part: 'items' }, { part: 'batches' }, { part: 'item0', item: 'Pipe 1/2" <A&B>' }]) {
    const q = askOpening('Sand & Sea', a, '2026-04-01', ON)
    // the rule the connector holds every question to
    assert.match(q, /^<ENVELOPE><HEADER>(<VERSION>1<\/VERSION>)?<TALLYREQUEST>Export( Data)?<\/TALLYREQUEST>/); assert.equal(q.match(/TALLYREQUEST/gi)!.length, 2)
    assert.match(q, /<SVTODATE TYPE="Date">20261231</); assert.match(q, /Sand &amp; Sea</)
  }
  const c = (year: string, books = '') => ({ name: 'x', masters: '', vouchers: '', year, books })
  assert.equal(yearStart(c('2024-04-01'), '2027-01-14'), '2026-04-01'); assert.equal(yearStart(c('2026-01-01'), ON), '2026-01-01')
  assert.equal(yearStart(c('2026-01-01', '2026-07-01'), ON), '2026-07-01'); assert.equal(yearStart(undefined, ON), '2026-01-01')
  assert.equal(otherDay('<PFXTO TYPE="Date">20261231</PFXTO>', ON), ''); assert.equal(otherDay('<PFXTO>31-Dec-26</PFXTO>', ON), ''); assert.equal(otherDay('<PFXTO>1-Dec-2026</PFXTO>', ON), '2026-12-01')
})
