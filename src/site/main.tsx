/* Entry of the public pages under /site (site.html). It loads none of the signed-in app: no store, no screens, no
   service worker, no session. The server sends site.html for /site and every address under it. */
import { StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
// the fonts come in through site.css, so the page shares no file with the signed-in app's bundles
import './site.css'
import { SiteView, pageTitle, useSiteSettings } from './Site'
import { langFromSearch, pageFromPath } from './settings'

function SiteRoot() {
  const page = pageFromPath(location.pathname), lang = langFromSearch(location.search)
  const { s, loaded } = useSiteSettings()
  useEffect(() => {
    const root = document.documentElement
    root.lang = lang
    root.dir = lang === 'ar' ? 'rtl' : 'ltr'
    document.title = pageTitle(page, lang)
  }, [page, lang])
  return <SiteView page={page} lang={lang} s={s} loaded={loaded} />
}

createRoot(document.getElementById('root')!).render(<StrictMode><SiteRoot /></StrictMode>)
