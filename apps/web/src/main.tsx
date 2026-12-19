import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import './index.css'
import { installNativeBackHandler } from './lib/nativeBack'

/**
 * VITE_APP_MODE=site builds only the customer website, served at / (for a public domain).
 * The default build serves the admin portal at / and the website at /site.
 */
async function boot() {
  const root = createRoot(document.getElementById('root')!)
  if (import.meta.env.VITE_APP_MODE === 'site') {
    const { SiteApp } = await import('./site/SiteApp')
    root.render(
      <StrictMode>
        <BrowserRouter>
          <SiteApp />
        </BrowserRouter>
      </StrictMode>,
    )
    return
  }
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

installNativeBackHandler()
void boot()

// Installable app: the service worker only runs on the deployed (HTTPS) build, never in `vite dev`.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {})
  })
}
