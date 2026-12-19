/**
 * Android app back button / back gesture.
 *
 * The native shell (apps/mobile/native/android/MainActivity.java) calls `window.__amberBack()` on
 * every back press and acts on the answer:
 *   'handled' → the web app dealt with it (closed a dialog/menu, or went back one screen);
 *   'exit'    → already on the home screen, so the app is moved to the background (not closed).
 * Without this, Android's back gesture (an easy accidental swipe from the screen edge) left the page
 * or closed the app while a form or dialog was open.
 */

export const BACK_EVENT = 'amber:back'

declare global {
  interface Window {
    __amberBack?: () => 'handled' | 'exit'
  }
}

function pressEscape() {
  const target = (document.activeElement as HTMLElement | null) ?? document.body
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }))
}

export function installNativeBackHandler() {
  window.__amberBack = () => {
    // 1. Anything listening (e.g. the mobile sidebar) may claim the back press.
    const event = new Event(BACK_EVENT, { cancelable: true })
    if (!window.dispatchEvent(event)) return 'handled'

    // 2. An open dialog, drawer or the search palette closes like it does with the Esc key.
    if (document.querySelector('[role="dialog"]')) {
      pressEscape()
      return 'handled'
    }

    // 3. Go back one screen inside the app (react-router keeps the history index in history.state.idx).
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0
    if (idx > 0) {
      window.history.back()
      return 'handled'
    }

    // 4. Deep in the app with no history (e.g. opened from a notification): go to the home screen.
    if (window.location.pathname !== '/' && !window.location.pathname.startsWith('/login')) {
      window.location.assign('/')
      return 'handled'
    }

    return 'exit'
  }
}
