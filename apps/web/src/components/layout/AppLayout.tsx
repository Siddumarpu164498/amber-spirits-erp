import { Menu, Moon, Sun } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { useTheme } from '@/context/ThemeContext'
import { cn } from '@/lib/format'
import { BACK_EVENT } from '@/lib/nativeBack'
import { BranchSelector } from './BranchSelector'
import { GlobalSearch } from './GlobalSearch'
import { NotificationsMenu } from './NotificationsMenu'
import { ProfileMenu } from './ProfileMenu'
import { Sidebar } from './Sidebar'

const COLLAPSE_KEY = 'wsm-sidebar-collapsed'

export function AppLayout() {
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSE_KEY) === '1')
  const [mobileOpen, setMobileOpen] = useState(false)
  const { resolved, toggle } = useTheme()
  const location = useLocation()

  useEffect(() => setMobileOpen(false), [location.pathname])

  // Android back button / gesture closes the open mobile menu before leaving the screen.
  useEffect(() => {
    if (!mobileOpen) return
    const onBack = (event: Event) => {
      event.preventDefault()
      setMobileOpen(false)
    }
    window.addEventListener(BACK_EVENT, onBack)
    return () => window.removeEventListener(BACK_EVENT, onBack)
  }, [mobileOpen])

  const toggleCollapsed = () => {
    setCollapsed((value) => {
      localStorage.setItem(COLLAPSE_KEY, value ? '0' : '1')
      return !value
    })
  }

  return (
    <div className="min-h-screen overflow-x-clip">
      <Sidebar
        collapsed={collapsed}
        onToggleCollapsed={toggleCollapsed}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />
      <div className={cn('min-w-0 transition-[padding] duration-300', collapsed ? 'lg:pl-[84px]' : 'lg:pl-72')}>
        <header className="sticky top-0 z-30 border-b border-zinc-200/70 bg-white/80 pt-[env(safe-area-inset-top)] backdrop-blur-xl dark:border-white/5 dark:bg-[#0a0a0a]/80">
          <div className="flex h-14 min-w-0 items-center gap-2 px-3 sm:h-[72px] sm:gap-3 sm:px-6 lg:px-8">
            <button
              onClick={() => setMobileOpen(true)}
              className="flex size-10 shrink-0 items-center justify-center rounded-xl text-zinc-600 hover:bg-zinc-100 lg:hidden dark:text-zinc-300 dark:hover:bg-white/5"
              aria-label="Open menu"
            >
              <Menu className="size-5" />
            </button>
            <div className="min-w-0 shrink">
              <BranchSelector />
            </div>
            <div className="flex min-w-0 flex-1 justify-end md:justify-center">
              <GlobalSearch />
            </div>
            <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
              <button
                onClick={toggle}
                className="shrink-0 flex size-10 items-center justify-center rounded-xl text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 dark:hover:bg-white/5 dark:hover:text-zinc-100"
                aria-label="Toggle theme"
              >
                {resolved === 'dark' ? <Sun className="size-5" /> : <Moon className="size-5" />}
              </button>
              <NotificationsMenu />
              <div className="mx-1 hidden h-8 w-px bg-zinc-200 sm:block dark:bg-white/10" />
              <ProfileMenu />
            </div>
          </div>
        </header>
        <main key={location.pathname} className="mx-auto max-w-[1600px] min-w-0 animate-slide-up px-3 pt-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-8 lg:px-8">
          <Outlet />
        </main>
      </div>
    </div>
  )
}