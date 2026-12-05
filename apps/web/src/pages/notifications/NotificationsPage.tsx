import { Bell, CheckCheck, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { NotificationIcon } from '@/components/layout/NotificationIcon'
import { Button } from '@/components/ui/Button'
import { Card, PageHeader } from '@/components/ui/Card'
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { Pagination, Tabs } from '@/components/ui/Misc'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage } from '@/lib/api'
import { cn, formatDateTime, timeAgo } from '@/lib/format'
import { notificationService } from '@/services/system.service'
import type { AppNotification } from '@/types'

export function NotificationsPage() {
  const toast = useToast()
  const navigate = useNavigate()
  const [filter, setFilter] = useState<'all' | 'unread'>('all')
  const [page, setPage] = useState(1)
  const { data, loading, error, reload, setData } = useAsync(
    () => notificationService.list({ page, pageSize: 20, unread: filter === 'unread' }),
    [page, filter],
  )

  const updateLocal = (id: string, patch: Partial<AppNotification>) =>
    setData((current) => current && { ...current, data: current.data.map((n) => (n.id === id ? { ...n, ...patch } : n)) })

  const open = async (notification: AppNotification) => {
    if (!notification.is_read) {
      await notificationService.markRead(notification.id).catch(() => undefined)
      updateLocal(notification.id, { is_read: true })
    }
    if (notification.link) navigate(notification.link)
  }

  const markAll = async () => {
    try {
      await notificationService.markAllRead()
      toast.success('All notifications marked as read')
      await reload()
    } catch (err) {
      toast.error('Could not update notifications', errorMessage(err))
    }
  }

  const remove = async (id: string) => {
    try {
      await notificationService.remove(id)
      await reload()
    } catch (err) {
      toast.error('Could not delete notification', errorMessage(err))
    }
  }

  return (
    <>
      <PageHeader
        title="Notifications"
        description="Security alerts, branch changes and account events for your account."
        actions={
          !!data?.unread && (
            <Button variant="outline" icon={<CheckCheck className="size-4" />} onClick={markAll}>
              Mark all as read
            </Button>
          )
        }
      />
      <div className="mb-5">
        <Tabs
          tabs={[
            { id: 'all', label: 'All' },
            { id: 'unread', label: `Unread${data?.unread ? ` (${data.unread})` : ''}` },
          ]}
          active={filter}
          onChange={(id) => {
            setFilter(id as 'all' | 'unread')
            setPage(1)
          }}
        />
      </div>
      <Card>
        {error ? (
          <ErrorState message={errorMessage(error)} onRetry={reload} />
        ) : loading && !data ? (
          <div className="space-y-4 p-6">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex gap-3">
                <Skeleton className="size-9 rounded-full" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-1/3" />
                  <Skeleton className="h-3 w-2/3" />
                </div>
              </div>
            ))}
          </div>
        ) : !data?.data.length ? (
          <EmptyState icon={<Bell />} title={filter === 'unread' ? 'No unread notifications' : 'No notifications yet'} description="You're all caught up." />
        ) : (
          <ul className="divide-y divide-zinc-100 dark:divide-white/5">
            {data.data.map((notification) => (
              <li
                key={notification.id}
                className={cn('group flex gap-4 px-5 py-4 transition sm:px-6', !notification.is_read && 'bg-wine-50/40 dark:bg-wine-500/[0.04]')}
              >
                <NotificationIcon type={notification.type} />
                <button onClick={() => open(notification)} className="min-w-0 flex-1 text-left">
                  <p className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-white">
                    {notification.title}
                    {!notification.is_read && <span className="size-2 rounded-full bg-wine-500" />}
                  </p>
                  <p className="mt-0.5 text-sm text-zinc-600 dark:text-zinc-300">{notification.message}</p>
                  <p className="mt-1 text-xs text-zinc-400" title={formatDateTime(notification.created_at)}>{timeAgo(notification.created_at)}</p>
                </button>
                <button
                  onClick={() => remove(notification.id)}
                  className="self-start rounded-lg p-2 text-zinc-300 opacity-0 transition group-hover:opacity-100 hover:bg-red-50 hover:text-red-600 focus:opacity-100 dark:hover:bg-red-500/10"
                  aria-label="Delete notification"
                >
                  <Trash2 className="size-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {data && <Pagination {...data.pagination} onChange={setPage} />}
      </Card>
    </>
  )
}
