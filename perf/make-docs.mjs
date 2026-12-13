// Documents of 100 and 200 lines through the API, timing each save (BR-69 "saving"). Stock first: POs of 200 lines received.
const base = 'http://localhost:4100/api'
const login = async who => { const r = await fetch(base + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: `${who}@marwacoast.example`, password: 'Profix-e2e-2026' }) }); return r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ') }
const ck = await login('layla')
const call = async (m, p, b) => { const t0 = performance.now(); const r = await fetch(base + p, { method: m, headers: { cookie: ck, 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() }, body: b ? JSON.stringify(b) : undefined }); const j = await r.json(); const ms = performance.now() - t0; if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${JSON.stringify(j).slice(0, 400)}`); return [j, ms] }
const today = new Date().toISOString().slice(0, 10)
const sup = (await call('GET', '/suppliers?limit=5'))[0].rows[0].id, cust = (await call('GET', '/customers?limit=5'))[0].rows[0].id
// stock items only (service/non-stock excluded): SYN numbers that are not multiples of 50 or 37
const stockSkus = []; for (let g = 1; stockSkus.length < 1000; g++) if (g % 50 && g % 37) stockSkus.push('SYN-' + String(g).padStart(5, '0'))
const out = []
for (let k = 0; k < 5; k++) {
  const lines = stockSkus.slice(k * 200, k * 200 + 200).map((sku, i) => ({ sku, qty: String(50 + i % 7), unitPrice: String(5 + i % 40) }))
  const [po, ms1] = await call('POST', '/purchase-orders', { supplierId: sup, wh: 'WH-DXB-MAIN', date: today, expectedDate: today, lines })
  const [, ms2] = await call('POST', `/purchase-orders/${po.id}/confirm`, {})
  const [, ms3] = await call('POST', `/purchase-orders/${po.id}/receive`, { date: today, lines: lines.map((l, i) => ({ lineNo: i + 1, qty: l.qty })) })
  const [, ms4] = await call('GET', `/purchase-orders/${po.id}`)
  out.push(`PO ${po.docNo} 200 lines: save ${ms1 | 0} ms, issue ${ms2 | 0} ms, receive all ${ms3 | 0} ms, reopen ${ms4 | 0} ms`)
}
for (const [nLines, from] of [[100, 0], [200, 100], [200, 300], [100, 500]]) {
  const lines = stockSkus.slice(from, from + nLines).map((sku, i) => ({ sku, qty: String(1 + i % 5), unitPrice: String(20 + i % 30), ...(i % 10 === 0 ? { discountPct: '5' } : {}) }))
  const [inv, ms1] = await call('POST', '/sales-invoices', { customerId: cust, wh: 'WH-DXB-MAIN', date: today, lines, deliver: true })
  const [, ms2] = await call('GET', `/sales-invoices/${inv.id}`)
  out.push(`Invoice ${inv.docNo} ${nLines} lines (invoice + delivery): save ${ms1 | 0} ms, reopen ${ms2 | 0} ms`)
  const [so, ms3] = await call('POST', '/sales-orders', { customerId: cust, wh: 'WH-DXB-MAIN', date: today, lines })
  const [, ms4] = await call('GET', `/sales-orders/${so.id}`)
  out.push(`Sales order ${so.docNo} ${nLines} lines: save ${ms3 | 0} ms, reopen ${ms4 | 0} ms`)
  const [q, ms5] = await call('POST', '/quotations', { customerId: cust, branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', date: today, lines })
  out.push(`Quotation ${q.docNo} ${nLines} lines: save ${ms5 | 0} ms`)
}
console.log(out.join('\n'))
