import { useEffect, useMemo, useState } from 'react'
import { ALL_BRANCHES, useBranch } from '@/context/BranchContext'
import { useDebounce } from './useDebounce'

const ALL_BRANCHES_PARAM = {} as { branch_id?: string }

/** `{ branch_id }` for the branch chosen in the header selector, or `{}` for all permitted branches. */
export function useBranchParam() {
  const { selectedBranchId } = useBranch()
  return useMemo(
    () => (selectedBranchId === ALL_BRANCHES ? ALL_BRANCHES_PARAM : { branch_id: selectedBranchId }),
    [selectedBranchId],
  )
}

/**
 * Page + search state for server-paginated lists. The page resets to 1 whenever the search,
 * the header branch or any of `resetOn` changes.
 */
export function useListQuery(resetOn: unknown[] = [], pageSize = 20) {
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebounce(search.trim())
  const branch = useBranchParam()
  const branchKey = branch.branch_id ?? ALL_BRANCHES
  const resetKey = JSON.stringify(resetOn)

  useEffect(() => {
    setPage(1)
  }, [debouncedSearch, branchKey, resetKey])

  /** Stable reference — a fresh object every render retriggers useAsync in an infinite loop. */
  const params = useMemo(
    () => ({ page, pageSize, search: debouncedSearch || undefined, ...branch }),
    [page, pageSize, debouncedSearch, branch],
  )

  return {
    page,
    setPage,
    pageSize,
    search,
    setSearch,
    debouncedSearch,
    branch,
    /** Common query parameters: page, pageSize, search, branch_id. */
    params,
  }
}
