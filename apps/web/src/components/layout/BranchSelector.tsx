import { Building2, Check, ChevronDown, Layers } from 'lucide-react'
import type { ReactNode } from 'react'
import { ALL_BRANCHES, useBranch } from '@/context/BranchContext'
import { cn } from '@/lib/format'
import { Dropdown } from '../ui/Misc'

export function BranchSelector() {
  const { selectedBranchId, selectedBranch, branches, canSelectAll, allLabel, selectBranch } = useBranch()
  const label = selectedBranchId === ALL_BRANCHES ? allLabel : (selectedBranch?.name ?? 'Select branch')

  if (branches.length === 0) {
    return (
      <span className="hidden items-center gap-2 rounded-xl border border-dashed border-zinc-300 px-3 py-2 text-xs text-zinc-500 sm:inline-flex dark:border-zinc-700">
        <Building2 className="size-4" /> No branches yet
      </span>
    )
  }

  return (
    <Dropdown
      align="left"
      className="w-[min(18rem,calc(100vw-2rem))]"
      trigger={({ open, toggle }) => (
        <button
          onClick={toggle}
          disabled={!canSelectAll && branches.length <= 1}
          className={cn(
            'flex h-10 max-w-[9.5rem] items-center gap-2 rounded-xl border border-zinc-200 bg-white pr-2 pl-1.5 text-left text-sm shadow-sm transition hover:border-wine-300 disabled:cursor-default disabled:hover:border-zinc-200 sm:max-w-[220px] sm:gap-2.5 sm:pr-2.5 sm:pl-2',
            'dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-wine-700',
            open && 'border-wine-400 ring-4 ring-wine-500/10',
          )}
        >
          <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-wine-50 text-wine-700 dark:bg-wine-500/15 dark:text-wine-300">
            {selectedBranchId === ALL_BRANCHES ? <Layers className="size-4" /> : <Building2 className="size-4" />}
          </span>
          <span className="min-w-0 flex-1">
            <span className="hidden text-[10px] font-semibold tracking-wider text-zinc-400 uppercase sm:block">Branch</span>
            <span className="block truncate text-xs font-medium text-zinc-800 sm:text-sm dark:text-zinc-100">{label}</span>
          </span>
          {(canSelectAll || branches.length > 1) && <ChevronDown className={cn('hidden size-4 text-zinc-400 transition sm:block', open && 'rotate-180')} />}
        </button>
      )}
    >
      {(close) => (
        <div className="max-h-80 overflow-y-auto p-1.5">
          {canSelectAll && (
            <Option
              active={selectedBranchId === ALL_BRANCHES}
              title={allLabel}
              subtitle={`${branches.length} branch${branches.length === 1 ? '' : 'es'} combined`}
              icon={<Layers className="size-4" />}
              onClick={() => {
                selectBranch(ALL_BRANCHES)
                close()
              }}
            />
          )}
          {canSelectAll && <div className="my-1 h-px bg-zinc-100 dark:bg-white/5" />}
          {branches.map((branch) => (
            <Option
              key={branch.id}
              active={selectedBranchId === branch.id}
              title={branch.name}
              subtitle={`${branch.code}${branch.status !== 'active' ? ` · ${branch.status}` : ''}`}
              icon={<Building2 className="size-4" />}
              muted={branch.status !== 'active'}
              onClick={() => {
                selectBranch(branch.id)
                close()
              }}
            />
          ))}
        </div>
      )}
    </Dropdown>
  )
}

function Option({
  active,
  title,
  subtitle,
  icon,
  muted,
  onClick,
}: {
  active: boolean
  title: string
  subtitle: string
  icon: ReactNode
  muted?: boolean
  onClick: () => void
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition',
        active ? 'bg-wine-50 dark:bg-wine-500/10' : 'hover:bg-zinc-50 dark:hover:bg-white/5',
        muted && 'opacity-60',
      )}
    >
      <span
        className={cn(
          'flex size-8 items-center justify-center rounded-lg',
          active ? 'bg-wine-600 text-zinc-950' : 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400',
        )}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-zinc-800 dark:text-zinc-100">{title}</span>
        <span className="block truncate text-xs text-zinc-500 capitalize">{subtitle}</span>
      </span>
      {active && <Check className="size-4 text-wine-600 dark:text-wine-400" />}
    </button>
  )
}
