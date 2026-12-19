import { useAuth } from '@/context/AuthContext'

/** Mirrors the API's canSeeCost: cost price and stock at cost are for finance, P&L and purchasing roles only. */
export const COST_PERMISSIONS = ['finance.view', 'profit_loss.view', 'purchases.view'] as const

export function useCanSeeCost() {
  const { canAny } = useAuth()
  return canAny(...COST_PERMISSIONS)
}
