import { Checkbox } from '@/components/ui/Field'
import { cn } from '@/lib/format'
import type { Permission } from '@/types'

const ACTIONS = ['view', 'create', 'update', 'delete'] as const

export const MODULE_LABELS: Record<string, string> = {
  dashboard: 'Dashboard',
  branches: 'Branch Management',
  sales: 'Sales',
  government: 'Government',
  depot_outlet: 'Depot Wise Outlet',
  units: 'Units',
  products: 'Products',
  categories: 'Categories',
  inventory: 'Stock Management',
  purchases: 'Purchases',
  suppliers: 'Suppliers',
  finance: 'Finance',
  materials: 'Finance — Materials',
  stock_working: 'Finance — Stock Working (Conti, SSPL, AP)',
  cost_sheets: 'Finance — Cost sheets',
  payments: 'Payments',
  cheques: 'Cheques & Receipts',
  expenses: 'Expenses',
  profit_loss: 'Profit & Loss',
  employees: 'Employees',
  attendance: 'Attendance',
  vehicles: 'Vehicle Tracking',
  excel: 'Excel Management',
  commissions: 'Competition / Commission',
  customers: 'Customer Management',
  reports: 'Reports',
  website: 'Website Management',
  notifications: 'Notifications',
  settings: 'Settings',
  users: 'Users',
  roles: 'Roles & Permissions',
  audit: 'Audit Logs',
}

interface PermissionMatrixProps {
  permissions: Permission[]
  isChecked: (code: string) => boolean
  onToggle: (code: string, checked: boolean) => void
  isDisabled?: (code: string) => boolean
  /** Marks cells that differ from a baseline (e.g. user overrides vs. role). */
  isModified?: (code: string) => boolean
}

export function PermissionMatrix({ permissions, isChecked, onToggle, isDisabled, isModified }: PermissionMatrixProps) {
  const modules = [...new Set(permissions.map((p) => p.module))]
  const available = new Set(permissions.map((p) => p.code))

  return (
    <div className="overflow-x-auto rounded-2xl border border-zinc-200 dark:border-zinc-800">
      <table className="w-full min-w-[560px] text-sm">
        <thead>
          <tr className="bg-zinc-50 text-xs font-semibold tracking-wide text-zinc-500 uppercase dark:bg-white/[0.02]">
            <th className="px-4 py-3 text-left">Module</th>
            {ACTIONS.map((action) => (
              <th key={action} className="px-3 py-3 text-center">{action}</th>
            ))}
            <th className="px-3 py-3 text-center">All</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100 dark:divide-white/5">
          {modules.map((module) => {
            const codes = ACTIONS.map((action) => `${module}.${action}`).filter((code) => available.has(code))
            const enabledCodes = codes.filter((code) => !isDisabled?.(code))
            const checkedCount = codes.filter(isChecked).length
            return (
              <tr key={module} className="transition hover:bg-zinc-50/60 dark:hover:bg-white/[0.02]">
                <td className="px-4 py-2.5 font-medium text-zinc-800 dark:text-zinc-200">{MODULE_LABELS[module] ?? module}</td>
                {ACTIONS.map((action) => {
                  const code = `${module}.${action}`
                  if (!available.has(code)) return <td key={action} />
                  return (
                    <td key={action} className={cn('px-3 py-2.5 text-center', isModified?.(code) && 'bg-gold-100/60 dark:bg-gold-500/10')}>
                      <Checkbox checked={isChecked(code)} disabled={isDisabled?.(code)} onChange={(checked) => onToggle(code, checked)} />
                    </td>
                  )
                })}
                <td className="px-3 py-2.5 text-center">
                  <Checkbox
                    checked={checkedCount === codes.length}
                    indeterminate={checkedCount > 0}
                    disabled={enabledCodes.length === 0}
                    onChange={(checked) => enabledCodes.forEach((code) => onToggle(code, checked))}
                  />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
