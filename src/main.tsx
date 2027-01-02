import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/carlito/400.css'
import '@fontsource/carlito/700.css'
import '@fontsource/plus-jakarta-sans/400.css'
import '@fontsource/plus-jakarta-sans/500.css'
import '@fontsource/plus-jakarta-sans/600.css'
import '@fontsource/plus-jakarta-sans/700.css'
import '@fontsource/plus-jakarta-sans/800.css'
import '@fontsource/ibm-plex-sans-arabic/400.css'
import '@fontsource/ibm-plex-sans-arabic/500.css'
import '@fontsource/ibm-plex-sans-arabic/600.css'
import '@fontsource/ibm-plex-sans-arabic/700.css'
import '@fontsource/ibm-plex-sans/400.css'
import '@fontsource/ibm-plex-sans/500.css'
import '@fontsource/ibm-plex-sans/600.css'
import '@fontsource/ibm-plex-sans/700.css'
import '@fontsource/ibm-plex-sans/300-italic.css'
import '@fontsource/ibm-plex-sans/600-italic.css'
import './lib/fonts/brand/main.css'
import './styles.css'
import './components/fieldHelp.css'
import './components/askHelp.css'
import './components/busy.css'
import './components/reading.css'
import './components/r8-fit.css'
import './lib/spellCheck.css'
import './components/RichText.css'
import './reports/explorer/explorer.css'
import './backups.css'
import App from './App'
import { SelectSearch } from './components/SelectSearch'
import { FieldHelpHost } from './components/FieldHelp'
import { installNumberInputs } from './lib/numberInputs'
import { installLineLimits } from './lib/lineLimits'
import { installFieldLimits } from './lib/fieldLimits'
import { installStaleBuildReload } from './lib/staleBuild'
import { installDialogLayer } from './lib/dialogLayer'
import { installTabsA11y } from './lib/tabsA11y'
import { installPlainTips } from './lib/plainTips'
import { installBrandText } from './lib/brandText'
import { installPwa } from './lib/pwa'
import { installSpellCheck } from './lib/spellCheck'
import { AppErrorBoundary } from './components/AppErrorBoundary'

installNumberInputs()
installLineLimits()
installFieldLimits()
installStaleBuildReload()
installDialogLayer()
installTabsA11y()
installSpellCheck()
installPlainTips()
installBrandText()
installPwa(import.meta.env.PROD && import.meta.env.VITE_SERVER === '1')

createRoot(document.getElementById('root')!).render(<StrictMode><AppErrorBoundary><App /></AppErrorBoundary><AppErrorBoundary quiet><SelectSearch /></AppErrorBoundary><AppErrorBoundary quiet><FieldHelpHost /></AppErrorBoundary></StrictMode>)
