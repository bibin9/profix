import { plainAttr } from './i18n'

/** 26 Dec (UAT, Arabic: boxes in tooltips): a value inside an Arabic sentence is wrapped in invisible direction marks, which a
 *  browser's own tooltip may draw as small boxes. The mark is taken out of a tooltip as the pointer or the focus reaches it. */
export function installPlainTips() {
  const clean = (e: Event) => {
    for (let el = (e.target as Element | null)?.closest?.('[title]'); el; el = el.parentElement?.closest('[title]') ?? null) {
      const was = el.getAttribute('title')!, now = plainAttr(was)
      if (now !== was) el.setAttribute('title', now)
    }
  }
  document.addEventListener('pointerover', clean, true)
  document.addEventListener('focusin', clean, true)
}
