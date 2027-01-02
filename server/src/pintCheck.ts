/* A check of a PINT AE e-invoice XML before it goes to an ASP (report step 3A, PR 1). It reads the XML itself, not the
   data it was made from, so a fault in the XML writer shows here and not as a rejection from the ASP. It covers what the
   writer produces: the document is well formed, the fixed identifiers and mandatory parts are there, every amount is in
   the document's currency (only the AED VAT total may differ), the totals and VAT breakdowns add up, each category
   carries the rate or reason PINT AE asks for, and a credit note names the invoice it credits with its date.
   It is not the official PINT AE Schematron; the ASP still runs that. Sources: Peppol PINT AE Billing, EN 16931 BR-CO
   and BR-S/Z/E/O rules. */

export interface PintIssue { field: string; message: string; fix: string }

const FIX = 'This is a fault in how PROfixs wrote the e-invoice, not in your data. Please report it with the document number.'
const n2 = (v: number) => Math.round(v * 100) / 100
const num = (v: string | undefined) => v === undefined ? NaN : Number(v)

/** The text of each element named name (with the cbc: or cac: prefix) directly or deeper inside xml, in order. */
const all = (xml: string, name: string) => [...xml.matchAll(new RegExp(`<${name}(\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'g'))].map(m => ({ attrs: m[1] ?? '', body: m[2] ?? '' }))
const first = (xml: string, name: string) => all(xml, name)[0]
const text = (xml: string, name: string) => first(xml, name)?.body.trim()

/** Is every tag closed in the right order? Returns the first problem, or null. */
function wellFormed(xml: string): string | null {
  const stack: string[] = []
  const body = xml.replace(/^\s*<\?xml[^>]*\?>/, '')
  if (/<!\[CDATA\[|<!DOCTYPE/i.test(body)) return 'it holds a DOCTYPE or CDATA section'
  for (const m of body.matchAll(/<(\/?)([A-Za-z_][\w:.-]*)([^>]*?)(\/?)>/g)) {
    const [, close, name, , self] = m
    if (self) continue
    if (close) { const top = stack.pop(); if (top !== name) return `</${name}> closes <${top ?? 'nothing'}>` } else stack.push(name!)
  }
  if (stack.length !== 0) return `<${stack[stack.length - 1]}> is never closed`
  // a bare & that is not an entity
  if (/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/.test(body)) return 'it has an & that is not written as &amp;'
  return null
}

export function checkPintAe(xml: string): PintIssue[] {
  const out: PintIssue[] = []
  const add = (field: string, message: string) => out.push({ field, message, fix: FIX })
  const bad = wellFormed(xml)
  if (bad) { add('XML', `The e-invoice XML is not well formed: ${bad}.`); return out }
  const root = /<(Invoice|CreditNote)\s/.exec(xml)?.[1]
  if (!root) { add('XML', 'The XML is not an Invoice or a CreditNote.'); return out }
  const cn = root === 'CreditNote'
  if (text(xml, 'cbc:CustomizationID') !== 'urn:peppol:pint:billing-1@ae-1') add('BT-24 Specification identifier', 'The PINT AE specification identifier is missing or wrong.')
  if (!text(xml, 'cbc:ProfileID')) add('BT-23 Business process', 'The business process identifier is missing.')
  if (!/^[01]{8}$/.test(text(xml, 'cbc:ProfileExecutionID') ?? '')) add('BTAE-02 Transaction type', 'The transaction type flags are missing or not 8 digits of 0 and 1.')
  if (!text(xml, 'cbc:ID')) add('BT-1 Invoice number', 'The document number is missing.')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text(xml, 'cbc:IssueDate') ?? '')) add('BT-2 Issue date', 'The issue date is missing or not a date.')
  const type = text(xml, cn ? 'cbc:CreditNoteTypeCode' : 'cbc:InvoiceTypeCode')
  if (type !== (cn ? '381' : '380')) add('BT-3 Document type', `The document type code is ${type ?? 'missing'}.`)
  const ccy = text(xml, 'cbc:DocumentCurrencyCode') ?? ''
  if (!/^[A-Z]{3}$/.test(ccy)) add('BT-5 Invoice currency', 'The document currency is missing.')
  if (text(xml, 'cbc:TaxCurrencyCode') !== 'AED') add('BT-6 VAT accounting currency', 'The VAT accounting currency must be AED.')
  for (const side of ['cac:AccountingSupplierParty', 'cac:AccountingCustomerParty']) {
    const party = first(xml, side)?.body
    const who = side.includes('Supplier') ? 'seller' : 'buyer'
    if (!party) { add(who === 'seller' ? 'BG-4 Seller' : 'BG-7 Buyer', `The ${who} is missing.`); continue }
    if (!/<cbc:EndpointID schemeID="\d{4}">[^<]+<\/cbc:EndpointID>/.test(party)) add(who === 'seller' ? 'BT-34 Seller electronic address' : 'BT-49 Buyer electronic address', `The ${who}'s Peppol address is missing.`)
    if (!text(party, 'cbc:RegistrationName')) add(who === 'seller' ? 'BT-27 Seller name' : 'BT-44 Buyer name', `The ${who}'s legal name is missing.`)
    if (!/<cac:Country><cbc:IdentificationCode>[A-Z]{2}<\/cbc:IdentificationCode><\/cac:Country>/.test(party)) add(who === 'seller' ? 'BT-40 Seller country' : 'BT-55 Buyer country', `The ${who}'s country is missing.`)
  }
  if (cn) {
    const ref = first(xml, 'cac:BillingReference')?.body
    if (!ref || !text(ref, 'cbc:ID')) add('BT-25 Preceding invoice', 'The credit note does not name the invoice it credits.')
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(text(ref, 'cbc:IssueDate') ?? '')) add('BT-26 Preceding invoice date', 'The credit note does not give the date of the invoice it credits.')
  }

  // every amount is in the document currency; only a second VAT total, with no breakdown, may be in AED
  const totals = all(xml, 'cac:TaxTotal')
  const main = totals.filter(t => t.body.includes('<cac:TaxSubtotal>'))
  const aed = totals.filter(t => !t.body.includes('<cac:TaxSubtotal>'))
  const withoutAed = aed.reduce((x, t) => x.replace(t.body, ''), xml)
  const wrong = [...withoutAed.matchAll(/currencyID="([^"]*)"/g)].map(m => m[1]).filter(c => c !== ccy)
  if (wrong.length) add('BT-5 Invoice currency', `${wrong.length} amount${wrong.length === 1 ? ' is' : 's are'} in ${[...new Set(wrong)].join(', ')}, not the document currency ${ccy}.`)
  if (main.length !== 1) add('BG-23 VAT breakdown', `There should be one VAT total with its breakdown, and there are ${main.length}.`)
  if (ccy && ccy !== 'AED') {
    if (aed.length !== 1 || !/currencyID="AED"/.test(aed[0]?.body ?? '')) add('BT-111 VAT total in AED', `The document is in ${ccy}, so it must also state its VAT total in AED.`)
  } else if (aed.length) add('BT-111 VAT total in AED', 'An AED document states its VAT total once.')

  const lineTag = cn ? 'cac:CreditNoteLine' : 'cac:InvoiceLine'
  const lines = all(xml, lineTag).map(l => {
    const cat = first(l.body, 'cac:ClassifiedTaxCategory')?.body ?? ''
    return { id: text(l.body, 'cbc:ID'), amount: num(text(l.body, 'cbc:LineExtensionAmount')), qty: num(text(l.body, cn ? 'cbc:CreditedQuantity' : 'cbc:InvoicedQuantity')),
      name: text(l.body, 'cbc:Name') ?? '', category: text(cat, 'cbc:ID') ?? '', percent: text(cat, 'cbc:Percent') }
  })
  if (!lines.length) add('BG-25 Invoice lines', 'The document has no lines.')
  for (const l of lines) {
    if (!(l.qty > 0)) add('BT-129 Invoiced quantity', `Line ${l.id} has no quantity above zero.`)
    if (!l.name) add('BT-153 Item name', `Line ${l.id} has no item name.`)
    if (!Number.isFinite(l.amount)) add('BT-131 Line net amount', `Line ${l.id} has no amount.`)
    if (!['S', 'Z', 'E', 'AE', 'O'].includes(l.category)) add('BT-151 Line VAT category', `Line ${l.id} has VAT category "${l.category}".`)
    if (l.category === 'O' && l.percent !== undefined) add('BR-O-05 Out of scope line', `Line ${l.id} is outside the scope of VAT but states a rate.`)
  }

  const lmt = first(xml, 'cac:LegalMonetaryTotal')?.body
  if (!lmt) { add('BG-22 Document totals', 'The document totals are missing.'); return out }
  const lineExt = num(text(lmt, 'cbc:LineExtensionAmount')), taxExcl = num(text(lmt, 'cbc:TaxExclusiveAmount')), taxIncl = num(text(lmt, 'cbc:TaxInclusiveAmount'))
  const rounding = num(text(lmt, 'cbc:PayableRoundingAmount') ?? '0'), payable = num(text(lmt, 'cbc:PayableAmount'))
  const sumLines = n2(lines.reduce((t, l) => t + (Number.isFinite(l.amount) ? l.amount : 0), 0))
  if (n2(lineExt) !== sumLines) add('BR-CO-10 Sum of line amounts', `The lines add up to ${sumLines.toFixed(2)} but the total of lines says ${lineExt}.`)
  if (n2(taxExcl) !== n2(lineExt)) add('BR-CO-13 Total without VAT', `The total without VAT (${taxExcl}) is not the total of lines (${lineExt}).`)
  const mainTax = main[0] ? num(text(main[0].body.replace(/<cac:TaxSubtotal>[\s\S]*<\/cac:TaxSubtotal>/, ''), 'cbc:TaxAmount')) : NaN
  if (n2(taxIncl) !== n2(taxExcl + mainTax)) add('BR-CO-15 Total with VAT', `The total with VAT (${taxIncl}) is not the total without VAT plus the VAT (${n2(taxExcl + mainTax).toFixed(2)}).`)
  if (n2(payable) !== n2(taxIncl + rounding)) add('BR-CO-16 Amount due', `The amount due (${payable}) is not the total with VAT${rounding ? ' plus the rounding' : ''} (${n2(taxIncl + rounding).toFixed(2)}).`)
  // the standard sets no limit on the rounding (BT-114): a round-off typed on the document is stated there. A difference nobody
  // typed is caught before this, when the document's own totals are checked (einvoice.ts, validate)

  if (main[0]) {
    const subs = all(main[0].body, 'cac:TaxSubtotal').map(s => {
      const cat = first(s.body, 'cac:TaxCategory')?.body ?? ''
      return { taxable: num(text(s.body, 'cbc:TaxableAmount')), tax: num(text(s.body.replace(/<cac:TaxCategory>[\s\S]*<\/cac:TaxCategory>/, ''), 'cbc:TaxAmount')),
        category: text(cat, 'cbc:ID') ?? '', percent: text(cat, 'cbc:Percent'), reason: text(cat, 'cbc:TaxExemptionReason') ?? text(cat, 'cbc:TaxExemptionReasonCode') }
    })
    const sumSubs = n2(subs.reduce((t, x) => t + x.tax, 0))
    if (n2(mainTax) !== sumSubs) add('BR-CO-14 VAT total', `The VAT total (${mainTax}) is not the sum of the breakdowns (${sumSubs.toFixed(2)}).`)
    const seen = new Set<string>()
    for (const x of subs) {
      const key = `${x.category}|${x.percent ?? ''}`
      if (seen.has(key)) add('BG-23 VAT breakdown', `Category ${x.category}${x.percent ? ` at ${x.percent}%` : ''} is broken down twice.`)
      seen.add(key)
      const mine = lines.filter(l => l.category === x.category && (l.percent ?? '') === (x.percent ?? ''))
      const taxable = n2(mine.reduce((t, l) => t + l.amount, 0))
      if (n2(x.taxable) !== taxable) add(`BR-${x.category}-08 Taxable amount`, `Category ${x.category}${x.percent ? ` at ${x.percent}%` : ''}: the lines add up to ${taxable.toFixed(2)} but the breakdown says ${x.taxable}.`)
      if (x.category === 'S') {
        const want = n2(x.taxable * Number(x.percent) / 100)
        // each line's VAT is rounded on its own, so the sum may differ from one rounding of the whole by a fils a line
        if (!(Number(x.percent) > 0)) add('BR-S-05 Standard rate', 'A standard rated breakdown has no rate above zero.')
        else if (Math.abs(n2(x.tax) - want) > Math.max(0.01, mine.length * 0.01)) add('BR-S-09 VAT amount', `At ${x.percent}% the VAT on ${x.taxable} should be about ${want.toFixed(2)}, and it is ${x.tax}.`)
      } else if (n2(x.tax) !== 0) add(`BR-${x.category}-09 VAT amount`, `Category ${x.category} carries VAT of ${x.tax}; it must be 0.`)
      if (['Z', 'E', 'AE'].includes(x.category) && Number(x.percent ?? 'NaN') !== 0) add(`BR-${x.category}-05 VAT rate`, `Category ${x.category} must state a rate of 0.`)
      if (x.category === 'O' && x.percent !== undefined) add('BR-O-05 VAT rate', 'Outside the scope of VAT states no rate.')
      if (['E', 'AE', 'O'].includes(x.category) && !x.reason) add(`BR-${x.category}-10 Exemption reason`, `Category ${x.category} needs a reason.`)
    }
    for (const l of lines) if (!subs.some(x => x.category === l.category && (x.percent ?? '') === (l.percent ?? ''))) add('BR-CO-18 VAT breakdown', `Line ${l.id} (category ${l.category}) has no matching VAT breakdown.`)
  }
  return out
}
