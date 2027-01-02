import { useEffect, useState, useSyncExternalStore } from 'react'
import { Smartphone, Share, SquarePlus } from 'lucide-react'
import { Modal } from './ui'
import { t } from '../lib/i18n'
import { installWay, promptInstall, subscribeInstall } from '../lib/pwa'

/**
 * "Install app" in the user menu (mobile review 15 Dec): puts PROfixs on the home screen of a phone or tablet, where it opens
 * full screen like an app, with the same sign-in and the same company data. Shown only where it can be done and only while
 * it is not installed yet: Android and Chrome open their own install box, iPhone and iPad show the two Safari steps.
 */
export function InstallAppItem({ onDone }: { onDone: () => void }) {
  const way = useSyncExternalStore(subscribeInstall, installWay, () => 'none' as const)
  if (way === 'none') return null
  return <button role="menuitem" data-testid="install-app" onClick={() => { onDone(); if (way === 'prompt') void promptInstall(); else window.dispatchEvent(new Event('profix:install-steps')) }}>
    <Smartphone size={15} /> {t('Install app on this device')}
  </button>
}

/** The iPhone and iPad steps, opened from "Install app". Mounted once beside the user menu. */
export function InstallSteps() {
  const [open, setOpen] = useState(false)
  useEffect(() => { const f = () => setOpen(true); window.addEventListener('profix:install-steps', f); return () => window.removeEventListener('profix:install-steps', f) }, [])
  if (!open) return null
  return <Modal title="Install PROfixs on this iPhone or iPad" onClose={() => setOpen(false)} actions={<button className="btn btn-primary" onClick={() => setOpen(false)} data-testid="install-steps-ok">{t('Got it')}</button>}>
    <div className="install-steps" data-testid="install-steps">
      <p>{t('PROfixs then opens from your home screen, full screen like an app. You sign in with the same email and see the same company data.')}</p>
      <ol>
        <li><Share size={18} aria-hidden /> <span>{t('In Safari, tap the Share button (the square with an arrow), at the bottom or top of the screen.')}</span></li>
        <li><SquarePlus size={18} aria-hidden /> <span>{t('Scroll down and tap Add to Home Screen, then Add.')}</span></li>
      </ol>
    </div>
  </Modal>
}
