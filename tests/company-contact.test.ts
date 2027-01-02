import { test } from 'node:test'
import assert from 'node:assert/strict'
import { STANDARD_CONTACT, contactFoot, qrProblem, qrText, readContact, waNumber, webLink, type PaperContact } from '../src/lib/companyContact'
import { DEFAULT_PAPER, paperBody, paperSettings, type PaperSettings } from '../src/lib/customerPaper'
import { ALL_KINDS, PRESETS, addBlock, newTemplate, readLayout, taxGaps, withTemplate } from '../src/lib/paperTemplate'
import { letterfoot, letterhead } from '../src/lib/letterhead'
import { samplePaper } from '../src/lib/samplePaper'
import { seedData } from '../src/lib/seed'

/* 2 Jan (client): the company's address, phone, email and a QR code on every document, each where it is wanted. */
const d = seedData(), c = d.company
const on = (p: Partial<PaperContact>, more: Partial<PaperSettings> = {}): PaperSettings => ({ ...paperSettings({ ...DEFAULT_PAPER, ...more }), contact: readContact(p) })
const count = (html: string, s: string) => html.split(s).length - 1
const body = (kind: string, s: PaperSettings) => paperBody(samplePaper(d, kind), s)

test('nothing chosen: every document keeps its heading, with no code and no foot', () => {
  for (const k of ALL_KINDS) { const h = body(k, paperSettings(undefined)); assert.ok(h.includes(`<p>${c.address}</p><p>${c.phone}<br>${c.email}</p>`), k); assert.ok(!/class="cq/.test(h), k) }
  assert.equal(letterfoot(c), ''); assert.deepEqual(readContact({ address: 'x' as never }), STANDARD_CONTACT)
})
test('every document, in every look: each detail is printed once, where it was put, or not at all', () => {
  for (const look of ['cards', 'band', 'letterhead', 'plain'] as const) for (const k of ALL_KINDS) {
    const h = body(k, on({ address: 'left', phone: 'side', email: 'off', qr: 'right' }, { look }))
    const [head, foot] = h.split('class="cq-foot"')
    assert.ok(foot?.includes(`data-contact="address">${c.address}`), `${k} ${look}`); assert.ok(head!.includes(`data-contact="phone">${c.phone}`), `${k} ${look}`)
    assert.equal(count(h, 'data-contact="address"') + count(h, 'data-contact="phone"'), 2); assert.ok(!head!.split('pp-main')[0]!.includes(c.email), `${k} ${look}`); assert.equal(count(foot!, 'data-contact-qr'), 1, `${k} ${look}`)
  }
})
test('a tax invoice and a credit note keep the address when it is hidden; the others do not', () => {
  const s = on({ address: 'off' })
  for (const k of ['tax-invoice', 'credit-note']) assert.ok(body(k, s).includes(`<p>${c.address}</p>`), k)
  for (const k of ['quotation', 'receipt']) assert.ok(!body(k, s).includes(`<p>${c.address}</p>`), k)
  assert.ok(body('tax-invoice', on({ qr: 'top' })).includes('data-qr='), 'the tax code stays beside the contact code')
})
test('what the code opens', () => {
  const co = { name: 'Al Noor; Trading, LLC', phone: '04 777 0072', email: 'a@b.ae', address: 'Office 1\nDubai' }
  const card = qrText(co, { opens: 'card', to: '', words: '' })
  assert.match(card, /^BEGIN:VCARD\r\nVERSION:3\.0\r\n/); assert.ok(card.includes('FN:Al Noor\\; Trading\\, LLC')); assert.ok(card.includes('TEL;TYPE=WORK:+971 4 777 0072')); assert.ok(card.includes('Office 1\\nDubai'))
  assert.equal(waNumber('050 123 4567'), '971501234567'); assert.equal(waNumber('+971 50 123 4567'), '971501234567'); assert.equal(waNumber('00971501234567'), '971501234567'); assert.equal(waNumber('12'), ''); assert.equal(waNumber('0123'), '')
  assert.equal(webLink('www.company.ae'), 'https://www.company.ae'); assert.equal(webLink('http://a.ae/x?y=1'), 'http://a.ae/x?y=1')
  for (const bad of ['javascript:alert(1)', 'mailto:a@b.ae', 'hello', 'a b.ae', '']) assert.equal(webLink(bad), '', bad)
  assert.ok(qrProblem(co, { opens: 'link', to: '', words: '' })); assert.ok(qrProblem({ name: 'x' }, { opens: 'card', to: '', words: '' })); assert.equal(qrProblem(co, { opens: 'whatsapp', to: '', words: '' }), '')
  assert.equal(contactFoot(co, readContact({ qr: 'left', code: { opens: 'link', to: '', words: '' } })), '', 'a code with nothing to open is not printed')
  const evil = contactFoot({ ...co, address: '<img src=x>' }, readContact({ address: 'left', qr: 'left', code: { opens: 'link', to: 'https://a.ae/"><b>', words: '<script>' } })); assert.ok(!/<img|<script|<b>/.test(evil))
})
test('pages with the older heading follow the same choice', () => {
  const x = { ...c, paper: { contact: readContact({ address: 'center', phone: 'off', qr: 'side' }) } }
  // the card inside the code names every contact, so only what is read on the page counts here
  const h = letterhead(x, ['Pick list', '']).replace(/data-contact-qr="[^"]*"/, 'data-contact-qr'), f = letterfoot(x)
  assert.ok(!h.includes(c.address) && !h.includes(c.phone) && h.includes(c.email) && h.includes('data-contact-qr')); assert.ok(f.includes(c.address) && !f.includes('data-contact-qr'))
})
test('a print template: each is a part of its own, printed once, and the address part satisfies the tax check', () => {
  for (const p of PRESETS) {
    let rows = p.layout().rows; for (const id of ['address', 'phone', 'email', 'contactqr']) rows = addBlock(rows, id)
    const layout = readLayout({ ...p.layout(), rows, qr: { opens: 'link', to: 'www.pay.ae', words: 'Pay here' } }), s = withTemplate(paperSettings(undefined), { id: 't', ...newTemplate('T', p.id), layout })
    for (const k of ['tax-invoice', 'journal', 'statement']) { const h = body(k, s); assert.equal(count(h, `<p>${c.address}</p>`), 1, `${p.id} ${k}`); assert.equal(count(h, `<p>${c.email}</p>`), 1); assert.ok(h.includes('data-contact-qr="https://www.pay.ae"') && h.includes('Pay here')) }
  }
  const l = PRESETS[0]!.layout(), off = { ...l, off: ['company:address'] }
  assert.ok(taxGaps(off, ['tax-invoice']).includes('your address')); assert.ok(!taxGaps({ ...off, rows: addBlock(l.rows, 'address') }, ['tax-invoice']).includes('your address'))
})
