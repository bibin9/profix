import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { phoneProblem, phoneRoom, rangeProblem, takesKey, textKindOf, textProblem, type TextKind } from '../src/lib/fieldRules'

test('the server keeps an exact copy of the field rules', () => {
  assert.equal(readFileSync('server/src/fieldRules.ts', 'utf8'), readFileSync('src/lib/fieldRules.ts', 'utf8'))
})

test('phone: UAE mobile, landline, 600 and 800 numbers pass, any other length is refused', () => {
  for (const ok of ['501234567', '0501234567', '50 123 4567', '050-123-4567', '04 123 4567', '4 123 4567', '600 555 555', '800 4357', '+971 50 123 4567', '00971501234567', '971501234567', '+971 0551234567', '9 712 3456', ''])
    assert.equal(phoneProblem(ok, '+971'), '', ok)
  for (const bad of ['1', '12345', '50123456', '5012345678', '50123456789012345', '1 123 4567', '000000000', '+971 50 123 45678', '0000000000'])
    assert.match(phoneProblem(bad, '+971'), /UAE number|digits/, bad)
  assert.match(phoneProblem('050-CALL-NOW', '+971'), /digits only/)
  assert.match(phoneProblem('050 123 4567 / 04 123 4567'), /one phone number/)
  assert.match(phoneProblem('50+1234567'), /digits only/)
})
test('phone: other countries by their calling code, typed in the box or kept beside it; with no code it is a UAE number', () => {
  assert.equal(phoneProblem('98450 12345', '+91'), '')
  assert.match(phoneProblem('98450 123', '+91'), /after \+91 must have 10 to 11 digits/)
  assert.equal(phoneProblem('+968 2455 0101'), ''); assert.equal(phoneProblem('+966 11 555 0101', '+971'), '')
  assert.match(phoneProblem('+968 2455 010199'), /7 to 8/)
  assert.equal(phoneProblem('+61 2 9374 4000'), '', 'a country not listed: 15 digits at most')
  assert.match(phoneProblem('+61 1234567890123456'), /digits/)
  assert.equal(phoneProblem('0501234567'), ''); assert.match(phoneProblem('12345678901234567890'), /UAE number/)
})
test('phone: the 10th digit of a UAE mobile and letters are not taken while typing', () => {
  assert.equal(phoneRoom('50 123 4567', '+971'), 9); assert.equal(phoneRoom('0501234567', '+971'), 10)
  const type = (kind: TextKind, keys: string, code?: string) => [...keys].reduce((t, k) => takesKey(kind, k, t + k, code) ? t + k : t, '')
  assert.equal(type('phone', '5012345678999999', '+971'), '501234567'); assert.equal(type('phone', '050123456789', '+971'), '0501234567')
  assert.equal(type('phone', '+9715012345678'), '+971501234567'); assert.equal(type('phone', '971501234567888'), '971501234567')
  assert.equal(type('phone', '050abc1234567x'), '0501234567'); assert.equal(type('phone', '984501234567', '+91').length, 11)
  assert.equal(type('phone', '8001234567999'), '8001234567'); assert.equal(type('phone', '97123456'), '97123456', 'a Fujairah landline')
  assert.equal(type('routing', '80332010199'), '803320101'); assert.equal(type('eid', '784-1990-1234567-199'), '784-1990-1234567-1'); assert.equal(type('iban', 'AE07033123456789012345699'), 'AE070331234567890123456')
  assert.equal(type('name', 'Any 1 (LLC) & Co.'), 'Any 1 (LLC) & Co.')
})
test('email, TRN, bank and identity numbers', () => {
  const cases: [TextKind, string[], string[]][] = [
    ['email', ['a@b.co', 'name.last+x@sub.company.ae'], ['a', 'a@b', 'a@b.c', 'a b@c.ae', 'a@b..ae', 'a@b.ae, c@d.ae', '@b.ae']],
    ['trn', ['100123456700003', '100 1234 5670 0003'], ['200123456700003', '10012345670000', '12345', 'ABC']],
    ['iban', ['AE07 0331 2345 6789 0123 456', 'ae070331234567890123456', 'GB82WEST12345698765432'], ['AE070331234567890123457', 'AE07', '0331234567890123456', 'GB82WEST1234569876543']],
    ['swift', ['EBILAEAD', 'EBILAEADXXX'], ['EBI', 'EBILAEADX', '12345678']],
    ['eid', ['784-1990-1234567-1', '784199012345671'], ['784-1990-1234567', '123-1990-1234567-1', '784-1890-1234567-1', 'P123456']],
    ['passport', ['N1234567', 'P1234'], ['1', 'ABCDEFG', 'N12345678901234567', 'N#12345']],
    ['idOrPassport', ['784-1990-1234567-1', 'N1234567'], ['784-1990', '123456789012345', 'x']],
    ['labourCard', ['10000000000001', '12345678'], ['ABC', '123', '123456789012345']],
    ['routing', ['803320101'], ['80332010', '8033201011']],
    ['poBox', ['123456', 'P.O. Box 1234'], ['Dubai', '12345678901']],
    ['postalCode', ['400001', 'SW1A 1AA'], ['Dubai', '123456789012']],
    ['ip', ['192.168.1.201'], ['192.168.1', '192.168.1.999', '1.2.3.4.5']],
    ['accountNo', ['1015550001', 'ABC-4455'], ['ABC', '12', '###1234']],
    ['hsCode', ['9405.11.00', '8539'], ['94', 'LED', '1234567890123']],
    ['name', ['3M', 'مؤسسة النور', 'A'], ['---', '***', '.']],
    ['person', ['Ahmed 2', 'أحمد'], ['12345', '...']],
  ]
  for (const [kind, ok, bad] of cases) {
    for (const v of [...ok, '', '  ']) assert.equal(textProblem(kind, v), '', `${kind}: ${v}`)
    for (const v of bad) { assert.notEqual(textProblem(kind, v), '', `${kind}: ${v}`); assert.match(textProblem(kind, v, {}, true), /[\u0600-\u06ff]/, `${kind} in Arabic`) }
  }
})
test('a box is told by its own label; look-alikes are left alone', () => {
  assert.equal(textKindOf('Phone'), 'phone'); assert.equal(textKindOf('Mobile / WhatsApp'), 'phone'); assert.equal(textKindOf('Mobile'), 'phone')
  assert.equal(textKindOf('TRN (VAT number)'), 'trn'); assert.equal(textKindOf('New Emirates ID number'), 'eid'); assert.equal(textKindOf('SWIFT (BIC)'), 'swift')
  for (const l of ['Phone number ID', 'Calling code', 'Note', 'Username', 'Reference', 'VAT number', 'Email subject']) assert.equal(textKindOf(l), null, l)
})
test('days, months, years and percentages keep to the limits the server has', () => {
  assert.equal(rangeProblem('Credit terms (days)', '30'), ''); assert.match(rangeProblem('Credit terms (days)', '9999'), /0 to 365 days/); assert.match(rangeProblem('Credit terms (days)', '1.5'), /whole number/); assert.match(rangeProblem('Credit terms (days)', '-1'), /0 to 365/)
  assert.match(rangeProblem('Default discount %', '150'), /0 to 99.99/); assert.match(rangeProblem('Useful life (months)', '0'), /1 to 600/); assert.match(rangeProblem('Years of experience', '99'), /60/)
  assert.equal(rangeProblem('Quantity', '99999'), ''); assert.equal(rangeProblem('Credit terms (days)', ''), '')
})
