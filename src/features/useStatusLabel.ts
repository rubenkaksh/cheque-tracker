import { useCallback } from 'react'
import { useAuth } from '../lib/auth'
import { labelForRole, type HistoryStatus } from '../data/transitions'

/** Status names as the signed-in role reads them. */
export function useStatusLabel(): (status: HistoryStatus) => string {
  const { role } = useAuth()
  return useCallback((s: HistoryStatus) => labelForRole(s, role), [role])
}
