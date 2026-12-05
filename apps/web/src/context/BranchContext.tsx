import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { BranchRef } from '@/types'
import { useAuth } from './AuthContext'

export const ALL_BRANCHES = 'all'

interface BranchContextValue {
  /** `all` or a branch id. Every branch-aware screen reads this and refetches when it changes. */
  selectedBranchId: string
  selectedBranch: BranchRef | null
  branches: BranchRef[]
  canSelectAll: boolean
  allLabel: string
  selectBranch: (id: string) => void
}

const BranchContext = createContext<BranchContextValue | null>(null)

const storageKey = (userId: string) => `wsm-branch:${userId}`

export function BranchProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth()
  const branches = useMemo(() => session?.branches ?? [], [session])
  const userId = session?.user.id
  const canSelectAll = !!session && (session.isCompanyWide || branches.length > 1)

  const [selectedBranchId, setSelected] = useState<string>(ALL_BRANCHES)

  const isValid = useCallback(
    (id: string) => (id === ALL_BRANCHES ? canSelectAll : branches.some((branch) => branch.id === id)),
    [branches, canSelectAll],
  )

  useEffect(() => {
    if (!userId) return
    const stored = localStorage.getItem(storageKey(userId))
    if (stored && isValid(stored)) setSelected(stored)
    else setSelected(canSelectAll ? ALL_BRANCHES : (branches[0]?.id ?? ALL_BRANCHES))
  }, [userId, isValid, canSelectAll, branches])

  const selectBranch = useCallback(
    (id: string) => {
      if (!userId || !isValid(id)) return
      localStorage.setItem(storageKey(userId), id)
      setSelected(id)
    },
    [userId, isValid],
  )

  const value = useMemo<BranchContextValue>(
    () => ({
      selectedBranchId,
      selectedBranch: branches.find((branch) => branch.id === selectedBranchId) ?? null,
      branches,
      canSelectAll,
      allLabel: session?.isCompanyWide ? 'All Branches' : 'All My Branches',
      selectBranch,
    }),
    [selectedBranchId, branches, canSelectAll, session?.isCompanyWide, selectBranch],
  )

  return <BranchContext.Provider value={value}>{children}</BranchContext.Provider>
}

export function useBranch() {
  const context = useContext(BranchContext)
  if (!context) throw new Error('useBranch must be used within BranchProvider')
  return context
}
