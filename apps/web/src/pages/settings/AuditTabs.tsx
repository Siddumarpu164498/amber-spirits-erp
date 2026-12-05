import { Activity, CheckCircle2, History, Search, XCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Card } from '@/components/ui/Card'
import { Input, Select } from '@/components/ui/Field'
import { Badge, EmptyState, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { Pagination } from '@/components/ui/Misc'
import { useBranch } from '@/context/BranchContext'
import { useAsync } from '@/hooks/useAsync'
import { useDebounce } from '@/hooks/useDebounce'
import { errorMessage } from '@/lib/api'
import { describeDevice, formatDateTime } from '@/lib/format'
import { auditService, branchParam } from '@/services/system.service'
import { portalByCode } from '@/config/portals'
import { LOGIN_FAILURE_REASONS } from './SecurityTab'

function useFilters() {
  const { selectedBranchId } = useBranch()
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const debounced = useDebounce(search.trim())
  useEffect(() => setPage(1), [debounced, selectedBranchId])
  return { selectedBranchId, search, setSearch, page, setPage, debounced }
}

function TableSkeleton() {
  return <div className="space-y-3 p-5">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-11 w-full" />)}</div>
}

export function LoginHistoryTab() {
  const { selectedBranchId, search, setSearch, page, setPage, debounced } = useFilters()
  const [outcome, setOutcome] = useState('')
  const { data, loading, error, reload } = useAsync(
    () => auditService.loginHistory({ page, search: debounced || undefined, success: outcome || undefined, ...branchParam(selectedBranchId) }),
    [page, debounced, outcome, selectedBranchId],
  )

  return (
    <Card>
      <div className="flex flex-col gap-3 border-b border-zinc-100 p-5 sm:flex-row dark:border-white/5">
        <Input icon={<Search />} placeholder="Search by user or identifier" value={search} onChange={(e) => setSearch(e.target.value)} wrapperClassName="flex-1" />
        <Select value={outcome} onChange={(e) => { setOutcome(e.target.value); setPage(1) }} wrapperClassName="sm:w-44" aria-label="Outcome">
          <option value="">All attempts</option>
          <option value="true">Successful</option>
          <option value="false">Failed</option>
        </Select>
      </div>
      {error ? (
        <ErrorState message={errorMessage(error)} onRetry={reload} />
      ) : loading && !data ? (
        <TableSkeleton />
      ) : !data?.data.length ? (
        <EmptyState icon={<History />} title="No sign-in attempts found" />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead>
              <tr className="bg-zinc-50/60 text-left text-xs font-semibold tracking-wide text-zinc-500 uppercase dark:bg-white/[0.02]">
                <th className="px-5 py-3">Outcome</th>
                <th className="px-3 py-3">User</th>
                <th className="px-3 py-3">Portal</th>
                <th className="px-3 py-3">Device</th>
                <th className="px-3 py-3">IP</th>
                <th className="px-5 py-3 text-right">When</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-white/5">
              {data.data.map((entry) => (
                <tr key={entry.id}>
                  <td className="px-5 py-3">
                    {entry.success ? (
                      <span className="inline-flex items-center gap-1.5 font-medium text-emerald-600"><CheckCircle2 className="size-4" /> Success</span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 font-medium text-red-600"><XCircle className="size-4" /> {LOGIN_FAILURE_REASONS[entry.failure_reason ?? ''] ?? 'Failed'}</span>
                    )}
                  </td>
                  <td className="px-3 py-3">
                    <p className="font-medium text-zinc-800 dark:text-zinc-100">{entry.user_name ?? 'Unknown account'}</p>
                    <p className="text-xs text-zinc-500">{entry.identifier}</p>
                  </td>
                  <td className="px-3 py-3 text-zinc-600 dark:text-zinc-300">{entry.portal ? (portalByCode(entry.portal)?.label ?? entry.portal) : '—'}</td>
                  <td className="px-3 py-3 text-zinc-600 dark:text-zinc-300">{describeDevice(entry.user_agent)}</td>
                  <td className="px-3 py-3 text-zinc-500">{entry.ip_address ?? '—'}</td>
                  <td className="px-5 py-3 text-right text-zinc-500">{formatDateTime(entry.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && <Pagination {...data.pagination} onChange={setPage} />}
    </Card>
  )
}

const ENTITY_TYPES = ['user', 'branch', 'role', 'session']

export function ActivityTab() {
  const { selectedBranchId, search, setSearch, page, setPage, debounced } = useFilters()
  const [entity, setEntity] = useState('')
  const { data, loading, error, reload } = useAsync(
    () => auditService.activity({ page, search: debounced || undefined, entity_type: entity || undefined, ...branchParam(selectedBranchId) }),
    [page, debounced, entity, selectedBranchId],
  )

  return (
    <Card>
      <div className="flex flex-col gap-3 border-b border-zinc-100 p-5 sm:flex-row dark:border-white/5">
        <Input icon={<Search />} placeholder="Search action or user" value={search} onChange={(e) => setSearch(e.target.value)} wrapperClassName="flex-1" />
        <Select value={entity} onChange={(e) => { setEntity(e.target.value); setPage(1) }} wrapperClassName="sm:w-44" aria-label="Record type">
          <option value="">All records</option>
          {ENTITY_TYPES.map((type) => <option key={type} value={type} className="capitalize">{type}</option>)}
        </Select>
      </div>
      {error ? (
        <ErrorState message={errorMessage(error)} onRetry={reload} />
      ) : loading && !data ? (
        <TableSkeleton />
      ) : !data?.data.length ? (
        <EmptyState icon={<Activity />} title="No activity recorded" description="Staff actions such as sign-ins, branch changes and user updates are logged here." />
      ) : (
        <ul className="divide-y divide-zinc-100 dark:divide-white/5">
          {data.data.map((entry) => (
            <li key={entry.id} className="flex flex-col gap-1 px-5 py-3.5 sm:flex-row sm:items-center sm:gap-4">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-zinc-100 text-zinc-500 dark:bg-zinc-800">
                  <Activity className="size-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm text-zinc-800 dark:text-zinc-100">
                    <span className="font-semibold">{entry.user_name ?? 'System'}</span>{' '}
                    <span className="text-zinc-600 dark:text-zinc-300">{humanizeAction(entry.action)}</span>
                  </p>
                  <p className="truncate text-xs text-zinc-500">
                    {[entry.branch_name, entry.ip_address, summarizeDetails(entry.details)].filter(Boolean).join(' · ')}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-3 pl-11 sm:pl-0">
                <Badge>{entry.action}</Badge>
                <span className="text-xs whitespace-nowrap text-zinc-500">{formatDateTime(entry.created_at)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
      {data && <Pagination {...data.pagination} onChange={setPage} />}
    </Card>
  )
}

function humanizeAction(action: string) {
  const [entity, verb = ''] = action.split('.')
  return `${verb.replace(/_/g, ' ')} ${entity === 'auth' ? '' : entity}`.trim()
}

function summarizeDetails(details: Record<string, unknown>) {
  const name = details.name ?? details.email ?? details.role ?? details.status
  return typeof name === 'string' ? name : ''
}
