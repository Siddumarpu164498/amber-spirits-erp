import { useEffect, useState } from 'react'
import { ALL_BRANCHES, useBranch } from '@/context/BranchContext'
import { useDebounce } from './useDebounce'

/** `{ branch_id }` for the branch chosen in the header selector, or `{}` for all permitted branches. */
export function useBranchParam() {
  const { selectedBranchId } = useBranch()
  return selectedBranchId === ALL_BRANCHES ? {} : { branch_id: selectedBranchId }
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

  return {
    page,
    setPage,
    pageSize,
    search,
    setSearch,
    debouncedSearch,
    branch,
    /** Common query parameters: page, pageSize, search, branch_id. */
    params: { page, pageSize, search: debouncedSearch || undefined, ...branch },
  }
}
