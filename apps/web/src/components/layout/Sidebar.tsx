import { ChevronsLeft, X } from 'lucide-react'
import { NavLink } from 'react-router-dom'
import { NAVIGATION } from '@/config/navigation'
import { useAuth, useSession } from '@/context/AuthContext'
import { cn } from '@/lib/format'
import { Logo } from './Logo'

interface SidebarProps {
  collapsed: boolean
  onToggleCollapsed: () => void
  mobileOpen: boolean
  onCloseMobile: () => void
}

export function Sidebar({ collapsed, onToggleCollapsed, mobileOpen, onCloseMobile }: SidebarProps) {
  const { can } = useAuth()
  const session = useSession()

  const groups = NAVIGATION.map((group) => ({
    ...group,
    items: group.items.filter((item) => item.permission === null || can(item.permission)),
  })).filter((group) => group.items.length > 0)

  return (
    <>
      <div
        className={cn(
          'fixed inset-0 z-40 bg-zinc-950/60 backdrop-blur-sm transition-opacity lg:hidden',
          mobileOpen ? 'opacity-100' : 'pointer-events-none opacity-0',
        )}
        onClick={onCloseMobile}
      />
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-50 flex flex-col border-r border-white/5 bg-[#0a0a0a] text-zinc-300 transition-all duration-300 ease-out',
          'bg-[radial-gradient(120%_60%_at_0%_0%,rgb(212_175_55/0.10),transparent_60%),radial-gradient(80%_40%_at_100%_100%,rgb(30_58_138/0.16),transparent_60%)]',
          collapsed ? 'lg:w-[84px]' : 'lg:w-72',
          'w-72',
          mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0',
        )}
      >
        <div className={cn('flex h-[72px] items-center justify-between px-5', collapsed && 'lg:justify-center lg:px-0')}>
          <Logo light className={collapsed ? 'lg:[&>div:last-child]:hidden' : undefined} />
          <button onClick={onCloseMobile} className="rounded-lg p-2 text-zinc-400 hover:bg-white/5 lg:hidden" aria-label="Close menu">
            <X className="size-5" />
          </button>
        </div>

        <nav className="flex-1 space-y-6 overflow-x-hidden overflow-y-auto px-3 pt-2 pb-6">
          {groups.map((group) => (
            <div key={group.label}>
              <p
                className={cn(
                  'mb-2 px-3 text-[11px] font-semibold tracking-[0.16em] text-zinc-500 uppercase',
                  collapsed && 'lg:text-center lg:text-[0px] lg:before:block lg:before:mx-auto lg:before:h-px lg:before:w-6 lg:before:bg-white/10',
                )}
              >
                {group.label}
              </p>
              <ul className="space-y-0.5">
                {group.items.map((item) => (
                  <li key={item.key}>
                    <NavLink
                      to={item.path}
                      end={item.path === '/'}
                      onClick={onCloseMobile}
                      title={collapsed ? item.label : undefined}
                      className={({ isActive }) =>
                        cn(
                          'group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-150',
                          collapsed && 'lg:justify-center lg:px-0',
                          isActive
                            ? 'bg-gradient-to-r from-wine-600/90 to-wine-700/70 text-zinc-950 shadow-lg shadow-wine-950/40'
                            : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100',
                        )
                      }
                    >
                      {({ isActive }) => (
                        <>
                          {isActive && <span className="absolute top-1/2 -left-3 h-6 w-1 -translate-y-1/2 rounded-r-full bg-gold-400" />}
                          <item.icon className={cn('size-[18px] shrink-0 transition', isActive ? 'text-gold-200' : 'text-zinc-500 group-hover:text-zinc-300')} />
                          <span className={cn('truncate', collapsed && 'lg:hidden')}>{item.label}</span>
                          {!item.ready && !collapsed && (
                            <span className="ml-auto rounded-md bg-white/5 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-zinc-500 uppercase">
                              Soon
                            </span>
                          )}
                        </>
                      )}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        <div className="border-t border-white/5 p-3">
          {!collapsed && (
            <div className="mb-2 rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/5">
              <p className="text-xs text-zinc-500">Signed in as</p>
              <p className="truncate text-sm font-semibold text-zinc-200">{session.user.role.name}</p>
              <p className="truncate text-xs text-gold-300/70">
                {session.isCompanyWide ? 'All branches' : `${session.branches.length} branch${session.branches.length === 1 ? '' : 'es'}`}
              </p>
            </div>
          )}
          <button
            onClick={onToggleCollapsed}
            className="hidden w-full items-center justify-center gap-2 rounded-xl py-2 text-xs font-medium text-zinc-500 transition hover:bg-white/5 hover:text-zinc-300 lg:flex"
          >
            <ChevronsLeft className={cn('size-4 transition-transform', collapsed && 'rotate-180')} />
            {!collapsed && 'Collapse sidebar'}
          </button>
        </div>
      </aside>
    </>
  )
}
