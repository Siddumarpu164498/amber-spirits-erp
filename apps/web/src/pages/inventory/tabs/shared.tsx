import type { Column } from '@/components/data/DataTable'
import { humanize } from '@/components/data/Stats'
import { Badge } from '@/components/ui/Feedback'
import { formatDateTime, formatNumber } from '@/lib/format'
import type { StockMovement } from '@/types/inventory'

export const ALL_MOVEMENT_TYPES = [
  'opening',
  'purchase',
  'sale',
  'sale_return',
  'sale_void',
  'purchase_return',
  'adjustment',
  'damage',
  'expiry',
  'transfer_in',
  'transfer_out',
  'import',
] as const

export const INWARD_TYPES = ['purchase', 'opening', 'transfer_in', 'import', 'sale_return'] as const
export const OUTWARD_TYPES = ['sale', 'damage', 'expiry', 'transfer_out', 'purchase_return'] as const
export const DAMAGED_TYPES = ['damage', 'expiry'] as const

export const PIE_COLORS = ['#d4af37', '#d4af37', '#0ea5e9', '#10b981', '#8b5cf6', '#f97316', '#64748b']

export function movementColumns(): Column<StockMovement>[] {
  return [
    {
      key: 'when',
      header: 'When',
      render: (r) => formatDateTime(r.created_at),
    },
    {
      key: 'product',
      header: 'Product',
      render: (r) => (
        <div>
          <p className="font-medium text-zinc-900 dark:text-white">{r.product_name}</p>
          <p className="text-xs text-zinc-500">{r.sku}</p>
        </div>
      ),
    },
    { key: 'branch', header: 'Branch', hideOnMobile: true, render: (r) => r.branch_name },
    {
      key: 'type',
      header: 'Type',
      render: (r) => <Badge tone={r.quantity_change < 0 ? 'danger' : 'success'}>{humanize(r.movement_type)}</Badge>,
    },
    {
      key: 'change',
      header: 'Change',
      align: 'right',
      render: (r) => (
        <span className={r.quantity_change < 0 ? 'text-red-600' : 'text-emerald-600'}>
          {r.quantity_change > 0 ? '+' : ''}
          {formatNumber(r.quantity_change)}
        </span>
      ),
    },
    { key: 'balance', header: 'Balance', align: 'right', render: (r) => formatNumber(r.balance_after) },
    {
      key: 'notes',
      header: 'Notes',
      hideOnMobile: true,
      render: (r) => r.notes || r.user_name || '—',
    },
  ]
}
