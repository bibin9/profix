import { useEffect } from 'react'
import { useApp, type DrawerSpec } from '../lib/store'
import type { ModuleId, PermAction } from '../lib/types'
import { chooseNew } from '../lib/selectKeys'

/** Keys a Tally user already knows. The voucher keys open the voucher on top of any screen, even while typing. */
export const TALLY_KEYS: { key: string; label: string; spec?: DrawerSpec; perm?: [ModuleId, PermAction] }[] = [
  { key: 'F5', label: 'Payment (pay a supplier)', spec: { kind: 'supplier-pay', full: true }, perm: ['finance', 'post'] },
  { key: 'F6', label: 'Receipt (customer payment)', spec: { kind: 'receipt-new', full: true }, perm: ['finance', 'post'] },
  { key: 'F7', label: 'Journal', spec: { kind: 'journal-new' }, perm: ['finance', 'post'] },
  { key: 'F8', label: 'Sales invoice', spec: { kind: 'invoice-new' }, perm: ['sales', 'create'] },
  { key: 'F9', label: 'Purchase bill', spec: { kind: 'bill-new', full: true }, perm: ['finance', 'create'] },
  { key: 'Ctrl+A', label: 'Accept: save the open form' },
  { key: 'Esc', label: 'Back: close the open form' },
  { key: 'Alt+C', label: 'Create a new master from the dropdown you are in' },
  { key: 'Alt+P', label: 'Print the open document' },
  { key: 'F1', label: 'Help for the field you are in (also Ctrl+/)' },
]

const topDrawer = () => { const all = document.querySelectorAll<HTMLElement>('.drawer'); return all[all.length - 1] }

export function TallyKeys() {
  const { openDrawer, can, shown, toast } = useApp()
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return // a screen's own handler (a dropdown's Alt+C, a list's keys) already took it
      // Alt+C on any dropdown with "+ New …", also one whose screen has no Alt+C of its own, and one inside a popup
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyC' && e.target instanceof HTMLSelectElement) {
        if (chooseNew(e.target)) e.preventDefault()
        return
      }
      const modal = [...document.querySelectorAll<HTMLElement>('.modal-wrap')].pop()
      if (modal) {
        // Ctrl+A saves a small "+ New …" popup (new price list, unit, category …), the way it saves a form.
        // A question with nothing to fill in (Discard what you entered?) is left to its buttons.
        if ((e.ctrlKey || e.metaKey) && !e.altKey && e.code === 'KeyA' && modal.querySelector('.modal-body input:not([type=checkbox]):not([type=radio]), .modal-body select, .modal-body textarea, .modal-body [contenteditable="true"]')) {
          const btn = [...modal.querySelectorAll<HTMLButtonElement>('.modal-actions .btn-primary:not([disabled])')].pop()
          if (btn) { e.preventDefault(); btn.click() }
        }
        return
      }
      const fk = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey ? TALLY_KEYS.find(k => k.spec && k.key === e.key) : undefined
      if (fk) {
        e.preventDefault()
        if (fk.perm && (!can(fk.perm[0], fk.perm[1]) || !shown(fk.perm[0]))) { toast('err', `${fk.key} ${fk.label}: your role may not do this.`); return }
        openDrawer({ ...fk.spec!, keep: true } as DrawerSpec)
        return
      }
      const d = topDrawer()
      if (!d) return
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.code === 'KeyA') {
        const btn = d.querySelector<HTMLButtonElement>('.drawer-foot .btn-primary:not([disabled])')
        if (btn) { e.preventDefault(); btn.click() }
        return
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyP') {
        e.preventDefault()
        // the document's own paper button, "Preview / PDF"; any other print button after it
        const all = [...d.querySelectorAll<HTMLButtonElement>('button:not([disabled])')], btn = all.find(b => b.dataset.testid?.endsWith('-print')) ?? all.find(b => /print/i.test(b.textContent ?? ''))
        if (btn) btn.click(); else window.print()
      }
    }
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h)
  }, [openDrawer, can, shown, toast])
  return null
}
