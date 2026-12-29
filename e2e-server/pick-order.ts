import type { Page } from '@playwright/test'

/** A new bill lists a supplier's orders only once the supplier is chosen (owner, 28 Dec): choose the order's supplier, then the order (by id or number). */
export async function billForOrder(page: Page, order: string) {
  const r = await page.request.get('/api/purchase-orders'); if (!r.ok()) throw new Error(`purchase orders: ${r.status()}`)
  const po = ((await r.json()) as { id: string; docNo: string; supplierId: string }[]).find(p => p.id === order || p.docNo === order)
  if (!po) throw new Error(`no purchase order ${order}`)
  const form = page.locator('.drawer').last()
  await form.getByTestId('bill-po-supplier').selectOption(po.supplierId)
  await form.getByTestId('bill-po').selectOption(po.id)
}
