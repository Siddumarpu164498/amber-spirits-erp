import { ChevronDown, KeyRound, LogOut, Monitor, Moon, Sun, UserRound } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useAuth, useSession } from '@/context/AuthContext'
import { useTheme, type ThemePreference } from '@/context/ThemeContext'
import { useConfirm } from '@/context/ConfirmContext'
import { AccentPicker } from '@/components/ui/AccentPicker'
import { cn } from '@/lib/format'
import { Avatar, Dropdown, MenuItem } from '../ui/Misc'

const THEMES: { id: ThemePreference; icon: typeof Sun; label: string }[] = [
  { id: 'light', icon: Sun, label: 'Light' },
  { id: 'dark', icon: Moon, label: 'Dark' },
  { id: 'system', icon: Monitor, label: 'System' },
]

export function ProfileMenu() {
  const session = useSession()
  const { logout } = useAuth()
  const { preference, setPreference } = useTheme()
  const confirm = useConfirm()
  const navigate = useNavigate()
  const { user } = session

  const signOut = async () => {
    const ok = await confirm({ title: 'Sign out?', message: 'You will need to sign in again to continue.', confirmLabel: 'Sign out' })
    if (!ok) return
    await logout()
    navigate('/login', { replace: true })
  }

  return (
    <Dropdown
      className="w-[min(18rem,calc(100vw-2rem))]"
      trigger={({ open, toggle }) => (
        <button
          onClick={toggle}
          className={cn(
            'flex items-center gap-2.5 rounded-xl py-1 pr-2 pl-1 transition hover:bg-zinc-100 dark:hover:bg-white/5',
            open && 'bg-zinc-100 dark:bg-white/5',
          )}
        >
          <Avatar name={user.fullName} src={user.avatarUrl} size="sm" />
          <span className="hidden text-left leading-tight md:block">
            <span className="block max-w-[140px] truncate text-sm font-semibold text-zinc-800 dark:text-zinc-100">{user.fullName}</span>
            <span className="block text-xs text-zinc-500">{user.role.name}</span>
          </span>
          <ChevronDown className="hidden size-4 text-zinc-400 md:block" />
        </button>
      )}
    >
      {(close) => (
        <div>
          <div className="flex items-center gap-3 border-b border-zinc-100 p-4 dark:border-white/5">
            <Avatar name={user.fullName} src={user.avatarUrl} />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-zinc-900 dark:text-white">{user.fullName}</p>
              <p className="truncate text-xs text-zinc-500">{user.email}</p>
              <p className="mt-0.5 text-[11px] font-medium text-wine-600 dark:text-wine-400">{user.role.name}</p>
            </div>
          </div>
          <div className="py-1.5">
            <MenuItem icon={<UserRound />} onClick={() => { navigate('/settings?tab=profile'); close() }}>
              My profile
            </MenuItem>
            <MenuItem icon={<KeyRound />} onClick={() => { navigate('/settings?tab=security'); close() }}>
              Password & sessions
            </MenuItem>
          </div>
          <div className="border-t border-zinc-100 px-3.5 py-3 dark:border-white/5">
            <p className="mb-2 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">Appearance</p>
            <div className="grid grid-cols-3 gap-1 rounded-xl bg-zinc-100 p-1 dark:bg-zinc-800/80">
              {THEMES.map((theme) => (
                <button
                  key={theme.id}
                  onClick={() => setPreference(theme.id)}
                  className={cn(
                    'flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition',
                    preference === theme.id
                      ? 'bg-white text-wine-700 shadow-sm dark:bg-zinc-700 dark:text-white'
                      : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200',
                  )}
                >
                  <theme.icon className="size-3.5" />
                  {theme.label}
                </button>
              ))}
            </div>
            <p className="mt-3 mb-2 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">Colour theme</p>
            <AccentPicker />
          </div>
          <div className="border-t border-zinc-100 py-1.5 dark:border-white/5">
            <MenuItem icon={<LogOut />} danger onClick={() => { close(); void signOut() }}>
              Sign out
            </MenuItem>
          </div>
        </div>
      )}
    </Dropdown>
  )
}
