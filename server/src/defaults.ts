/** Starting masters for every new company: units, UAE VAT codes and a trading chart of accounts. */

export const DEFAULT_UOMS: [code: string, name: string, decimals: number][] = [
  ['PCS', 'Pieces', 0], ['BOX', 'Box', 0], ['CTN', 'Carton', 0], ['PKT', 'Packet', 0], ['SET', 'Set', 0],
  ['ROLL', 'Roll', 0], ['LEN', 'Length', 0], ['MTR', 'Metre', 2], ['KG', 'Kilogram', 3], ['LTR', 'Litre', 3],
  ['DZN', 'Dozen', 0], ['PLT', 'Pallet', 0],
]

export const DEFAULT_TAX_CODES: [code: string, name: string, rate: number, kind: string][] = [
  ['SR', 'Standard rated 5%', 5, 'standard'],
  ['ZR', 'Zero rated (exports, qualifying supplies)', 0, 'zero'],
  ['EX', 'Exempt', 0, 'exempt'],
  ['RC', 'Reverse charge 5% (imports of services and goods)', 5, 'reverse'],
  ['OS', 'Out of scope', 0, 'out'],
]

/** Accounts the posting engine needs are marked with their purpose and are system accounts. */
export const DEFAULT_ACCOUNTS: { code: string; name: string; type: string; bank?: boolean; purpose?: string }[] = [
  { code: '1110', name: 'Bank Current Account', type: 'Asset', bank: true, purpose: 'bank' },
  { code: '1120', name: 'Petty Cash', type: 'Asset', bank: true, purpose: 'cash' },
  { code: '1130', name: 'Till Cash (POS)', type: 'Asset', bank: true, purpose: 'till' },
  { code: '1200', name: 'Accounts Receivable', type: 'Asset', purpose: 'ar' },
  { code: '1280', name: 'Advances to Suppliers', type: 'Asset', purpose: 'supplier_advance' },
  { code: '1300', name: 'Inventory', type: 'Asset', purpose: 'inventory' },
  { code: '1350', name: 'Goods in Transit', type: 'Asset', purpose: 'transit' },
  { code: '1410', name: 'VAT Input (Recoverable)', type: 'Asset', purpose: 'vat_in' },
  { code: '1450', name: 'Prepaid Expenses', type: 'Asset' },
  { code: '1500', name: 'Furniture & Equipment', type: 'Asset' },
  { code: '1510', name: 'Vehicles', type: 'Asset' },
  { code: '2100', name: 'Accounts Payable', type: 'Liability', purpose: 'ap' },
  { code: '2150', name: 'Goods Received Not Invoiced', type: 'Liability', purpose: 'grni' },
  { code: '2170', name: 'Advances from Customers', type: 'Liability', purpose: 'customer_advance' },
  { code: '2200', name: 'VAT Output (Payable)', type: 'Liability', purpose: 'vat_out' },
  { code: '2210', name: 'VAT Due to FTA', type: 'Liability', purpose: 'vat_due' },
  { code: '2300', name: 'Salaries Payable', type: 'Liability' },
  { code: '3000', name: 'Share Capital', type: 'Equity', purpose: 'capital' },
  { code: '3100', name: 'Opening Balance Equity', type: 'Equity', purpose: 'opening' },
  { code: '3200', name: 'Retained Earnings', type: 'Equity', purpose: 'retained' },
  { code: '4000', name: 'Sales', type: 'Income', purpose: 'sales' },
  { code: '4100', name: 'Other Income', type: 'Income' },
  { code: '4300', name: 'Exchange Gain / (Loss)', type: 'Income', purpose: 'fx' },
  { code: '4310', name: 'Unrealised Exchange Gain / (Loss)', type: 'Income', purpose: 'fx_unrealised' },
  { code: '4400', name: 'Discount Received', type: 'Income', purpose: 'discount_received' },
  { code: '5000', name: 'Cost of Goods Sold', type: 'Expense', purpose: 'cogs' },
  { code: '5050', name: 'Purchase Price Differences', type: 'Expense', purpose: 'price_diff' },
  { code: '5100', name: 'Stock Adjustments', type: 'Expense', purpose: 'stock_adjust' },
  { code: '5300', name: 'Discount Allowed', type: 'Expense', purpose: 'discount_allowed' },
  { code: '6100', name: 'Rent', type: 'Expense' },
  { code: '6610', name: 'Cash Over / Short', type: 'Expense', purpose: 'cash_over_short' },
  { code: '6200', name: 'Freight & Logistics', type: 'Expense' },
  { code: '6300', name: 'Utilities', type: 'Expense' },
  { code: '6400', name: 'Salaries & Allowances', type: 'Expense' },
  { code: '6600', name: 'Bank Charges', type: 'Expense', purpose: 'bank_charges' },
  { code: '6700', name: 'Office & Admin', type: 'Expense' },
  { code: '6800', name: 'Rounding Differences', type: 'Expense', purpose: 'rounding' },
]
