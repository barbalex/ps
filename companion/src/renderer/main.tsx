import { createRoot } from 'react-dom/client'

import { App } from './App.tsx'
import './styles.css'

// The one bridge to the main process (src/main/preload.ts); absent where the
// page is opened outside the companion — App says so then.
const root = document.getElementById('root')
if (root) createRoot(root).render(<App api={window.companion} />)
