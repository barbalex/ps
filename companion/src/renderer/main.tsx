import { createRoot } from 'react-dom/client'

import { languageOf, speak } from '../main/state.ts'
import { App } from './App.tsx'
import './styles.css'

// The one bridge to the main process (src/main/preload.ts); absent where the
// page is opened outside the companion — App says so then.
//
// The language the window speaks: what its browser says, at once, so that no
// desktop is shown English first. The main process's decision follows with
// the first view (App.tsx) — the same, unless PS_LANGUAGE overrode it.
const language = languageOf(navigator.language)
speak(language)
document.documentElement.lang = language

const root = document.getElementById('root')
if (root) createRoot(root).render(<App api={window.companion} />)
