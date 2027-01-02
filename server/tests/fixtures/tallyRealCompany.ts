/* A Tally export with what real companies hold: a foreign currency balance, money on account, sub-groups, compound and alternate
   units, part quantities, stock below zero, batches with and without an expiry date. Debits are negative, as Tally writes them. */
export const L = (name: string, parent: string, opening: string, more = '') => `<TALLYMESSAGE><LEDGER NAME="${name}" RESERVEDNAME=""><PARENT>${parent}</PARENT>${opening ? `<OPENINGBALANCE>${opening}</OPENINGBALANCE>` : ''}${more}</LEDGER></TALLYMESSAGE>`
const B = (ref: string, date: string, amount: string) => `<BILLALLOCATIONS.LIST><NAME>${ref}</NAME><BILLDATE>${date}</BILLDATE><OPENINGBALANCE>${amount}</OPENINGBALANCE></BILLALLOCATIONS.LIST>`
const lot = (g: string, b: string, q: string, v: string, x = '') => `<BATCHALLOCATIONS.LIST><GODOWNNAME>${g}</GODOWNNAME><BATCHNAME>${b}</BATCHNAME><OPENINGBALANCE>${q}</OPENINGBALANCE><OPENINGVALUE>${v}</OPENINGVALUE>${x}</BATCHALLOCATIONS.LIST>`
export const xml = (company: string, extra = '') => `<ENVELOPE><BODY><IMPORTDATA><REQUESTDESC><STATICVARIABLES><SVCURRENTCOMPANY>${company}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC><REQUESTDATA>
<TALLYMESSAGE><GROUP NAME="Staff Costs"><PARENT>Indirect Expenses</PARENT></GROUP></TALLYMESSAGE>
<TALLYMESSAGE><GROUP NAME="Site Staff"><PARENT>Staff Costs</PARENT></GROUP></TALLYMESSAGE>
<TALLYMESSAGE><GROUP NAME="Export Debtors"><PARENT>Sundry Debtors</PARENT></GROUP></TALLYMESSAGE>
<TALLYMESSAGE><UNIT NAME="Nos"><ISSIMPLEUNIT>Yes</ISSIMPLEUNIT></UNIT></TALLYMESSAGE><TALLYMESSAGE><UNIT NAME="Box"><ISSIMPLEUNIT>Yes</ISSIMPLEUNIT></UNIT></TALLYMESSAGE>
<TALLYMESSAGE><UNIT NAME="Sq.Ft"><ISSIMPLEUNIT>Yes</ISSIMPLEUNIT><DECIMALPLACES>2</DECIMALPLACES></UNIT></TALLYMESSAGE>
<TALLYMESSAGE><UNIT NAME="Box of 12 Nos"><ISSIMPLEUNIT>No</ISSIMPLEUNIT><BASEUNITS>Box</BASEUNITS><ADDITIONALUNITS>Nos</ADDITIONALUNITS><CONVERSION>12</CONVERSION></UNIT></TALLYMESSAGE>
<TALLYMESSAGE><GODOWN NAME="Main Location"/></TALLYMESSAGE>
${L('Emirates NBD', 'Bank Accounts', '-50000.00')}${L('Site Wages', 'Site Staff', '-3000.00')}${L('Inventory', 'Current Assets', '-700.00')}${L('Owner Capital', 'Capital Account', '40000.00')}
${L('Nairobi Traders', 'Export Debtors', '-$1000.00 @ AED 3.6725/$ = -AED 3672.50', B('EXP-1', '20261110', '-$1000.00 @ AED 3.6725/$ = -AED 3672.50'))}
${L('Partly On Account LLC', 'Sundry Debtors', '-8000.00', B('INV-9', '20261201', '-10000.00'))}
${L('Lump Sum Trading', 'Sundry Debtors', '-5000.00', B('INV-7', '20261201', '-4200.00') + '<LEDVATREGDETAILS.LIST><VATREGNUMBER>100456789000003</VATREGNUMBER></LEDVATREGDETAILS.LIST>')}
${L('Steel Supplier FZE', 'Sundry Creditors', '9000.00', B('S-1', '20261120', '9000.00') )}
<TALLYMESSAGE><STOCKITEM NAME="Marble Slab"><PARENT>Primary</PARENT><BASEUNITS>Sq.Ft</BASEUNITS>${lot('Main Location', 'Primary Batch', ' 10.25 Sq.Ft', '-1025.00')}</STOCKITEM></TALLYMESSAGE>
<TALLYMESSAGE><STOCKITEM NAME="Hinges"><PARENT>Hardware</PARENT><BASEUNITS>Box of 12 Nos</BASEUNITS><STANDARDPRICELIST.LIST><DATE>20260401</DATE><RATE>24.00/Box</RATE></STANDARDPRICELIST.LIST>${lot('Main Location', 'Primary Batch', ' 10-6 Box', '-126.00')}</STOCKITEM></TALLYMESSAGE>
<TALLYMESSAGE><STOCKITEM NAME="Door Lock"><PARENT>Hardware</PARENT><BASEUNITS>Nos</BASEUNITS><ADDITIONALUNITS>Box</ADDITIONALUNITS><DENOMINATOR> 1</DENOMINATOR><CONVERSION> 20</CONVERSION>${lot('Main Location', 'Primary Batch', ' 40 Nos = 2 Box', '-400.00')}${lot('Main Location', 'Primary Batch', '-5 Nos', '50.00')}</STOCKITEM></TALLYMESSAGE>
<TALLYMESSAGE><STOCKITEM NAME="Epoxy"><PARENT>Hardware</PARENT><BASEUNITS>Nos</BASEUNITS><ISBATCHWISEON>Yes</ISBATCHWISEON>${lot('Main Location', 'E1', ' 3 Nos', '-10.00', '<EXPIRYPERIOD>31-Mar-2028</EXPIRYPERIOD>')}${lot('Main Location', 'E2', ' 4 Nos', '-10.00')}</STOCKITEM></TALLYMESSAGE>
${extra}</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`
