import { Bell, BellOff, CheckCheck } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { cn, timeAgo } from '@/lib/format'
import { notificationService } from '@/services/system.service'
import type { AppNotification } from '@/types'
import { Skeleton } from '../ui/Feedback'
import { Dropdown } from '../ui/Misc'
import { NotificationIcon } from './NotificationIcon'

const POLL_MS = 60_000

export function NotificationsMenu() {
  const navigate = useNavigate()
  const [unread, setUnread] = useState(0)
  const [items, setItems] = useState<AppNotification[] | null>(null)
  const [loading, setLoading] = useState(false)

  const refreshCount = useCallback(() => {
    notificationService
      .unreadCount()
      .then((result) => setUnread(result.count))
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    refreshCount()
    const timer = setInterval(refreshCount, POLL_MS)
    window.addEventListener('focus', refreshCount)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', refreshCount)
    }
  }, [refreshCount])

  const loadList = async () => {
    setLoading(true)
    try {
      const result = await notificationService.list({ pageSize: 8 })
      setItems(result.data)
      setUnread(result.unread)
    } finally {
      setLoading(false)
    }
  }

  const open = async (notification: AppNotification, close: () => void) => {
    if (!notification.is_read) {
      await notificationService.markRead(notification.id).catch(() => undefined)
      setItems((list) => list?.map((n) => (n.id === notification.id ? { ...n, is_read: true } : n)) ?? null)
      setUnread((count) => Math.max(0, count - 1))
    }
    if (notification.link) {
      navigate(notification.link)
      close()
    }
  }

  const markAll = async () => {
    await notificationService.markAllRead()
    setItems((list) => list?.map((n) => ({ ...n, is_read: true })) ?? null)
    setUnread(0)
  }

  return (
    <Dropdown
      className="w-[min(92vw,380px)]"
      trigger={({ open: isOpen, toggle }) => (
        <button
          onClick={() => {
            if (!isOpen) void loadList()
            toggle()
          }}
          className="relative flex size-10 items-center justify-center rounded-xl text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 dark:hover:bg-white/5 dark:hover:text-zinc-100"
          aria-label={`Notifications${unread ? ` (${unread} unread)` : ''}`}
        >
          <Bell className="size-5" />
          {unread > 0 && (
            <span className="absolute top-1.5 right-1.5 flex min-w-[18px] items-center justify-center rounded-full bg-wine-600 px-1 text-[10px] leading-[18px] font-bold text-zinc-950 ring-2 ring-white dark:ring-zinc-950">
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </button>
      )}
    >
      {(close) => (
        <div>
          <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-3 dark:border-white/5">
            <div>
              <p className="text-sm font-semibold text-zinc-900 dark:text-white">Notifications</p>
              <p className="text-xs text-zinc-500">{unread} unread</p>
            </div>
            {unread > 0 && (
              <button onClick={markAll} className="flex items-center gap-1.5 text-xs font-medium text-wine-600 hover:text-wine-700 dark:text-wine-400">
                <CheckCheck className="size-3.5" /> Mark all read
              </button>
            )}
          </div>
          <div className="max-h-96 overflow-y-auto">
            {loading && !items ? (
              <div className="space-y-3 p-4">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="flex gap-3">
                    <Skeleton className="size-9 rounded-full" />
                    <div className="flex-1 space-y-2">
                      <Skeleton className="h-3.5 w-2/3" />
                      <Skeleton className="h-3 w-full" />
                    </div>
                  </div>
                ))}
              </div>
            ) : items && items.length === 0 ? (
              <div className="flex flex-col items-center px-6 py-10 text-center">
                <BellOff className="size-8 text-zinc-300 dark:text-zinc-600" />
                <p className="mt-3 text-sm font-medium text-zinc-700 dark:text-zinc-200">You're all caught up</p>
                <p className="text-xs text-zinc-500">New alerts will appear here.</p>
              </div>
            ) : (
              items?.map((notification) => (
                <button
                  key={notification.id}
                  onClick={() => open(notification, close)}
                  className={cn(
                    'flex w-full gap-3 border-b border-zinc-50 px-4 py-3 text-left transition last:border-0 hover:bg-zinc-50 dark:border-white/[0.03] dark:hover:bg-white/[0.03]',
                    !notification.is_read && 'bg-wine-50/40 dark:bg-wine-500/[0.04]',
                  )}
                >
                  <NotificationIcon type={notification.type} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-medium text-zinc-800 dark:text-zinc-100">{notification.title}</p>
                      {!notification.is_read && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-wine-500" />}
                    </div>
                    <p className="line-clamp-2 text-xs text-zinc-500 dark:text-zinc-400">{notification.message}</p>
                    <p className="mt-1 text-[11px] text-zinc-400">{timeAgo(notification.created_at)}</p>
                  </div>
                </button>
              ))
            )}
          </div>
          <Link
            to="/notifications"
            onClick={close}
            className="block border-t border-zinc-100 py-2.5 text-center text-xs font-semibold text-wine-600 hover:bg-zinc-50 dark:border-white/5 dark:text-wine-400 dark:hover:bg-white/[0.03]"
          >
            View all notifications
          </Link>
        </div>
      )}
    </Dropdown>
  )
}
