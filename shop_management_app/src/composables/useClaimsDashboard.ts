// Composable for admin claims dashboard with filtering
import type { FilteredClaim, ClaimStatus } from '@/lib/annotations-schema'

export interface UseClaimsDashboardReturn {
  claims: Ref<FilteredClaim[]>
  loading: Ref<boolean>
  error: Ref<string | null>
  filters: Ref<{
    status: ClaimStatus | 'all'
    hasAnnotations: boolean | null
    unansweredOnly: boolean
  }>
  fetchClaims: () => Promise<FilteredClaim[]>
  applyFilters: () => FilteredClaim[]
  updateClaimStatus: (claimId: number, status: ClaimStatus) => Promise<void>
}

export function useClaimsDashboard(): UseClaimsDashboardReturn {
  const claims = ref<FilteredClaim[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)
  
  const filters = ref({
    status: 'all' as ClaimStatus | 'all',
    hasAnnotations: null as boolean | null,
    unansweredOnly: false,
  })

  async function fetchClaims(): Promise<FilteredClaim[]> {
    loading.value = true
    error.value = null

    try {
      const queryParams = new URLSearchParams()
      queryParams.set('status', filters.value.status)
      if (filters.value.hasAnnotations !== null) {
        queryParams.set('hasAnnotations', String(filters.value.hasAnnotations))
      }
      queryParams.set('unansweredOnly', String(filters.value.unansweredOnly))

      const result = await $fetch<FilteredClaim[]>(
        `/api/claims/filtered?${queryParams.toString()}`
      )
      claims.value = result
      return result
    } catch (err: any) {
      error.value = err.statusMessage || 'Failed to fetch claims'
      return []
    } finally {
      loading.value = false
    }
  }

  function applyFilters(): FilteredClaim[] {
    let filtered = [...claims.value]

    // Apply status filter
    if (filters.value.status !== 'all') {
      filtered = filtered.filter(c => c.status === filters.value.status)
    }

    // Apply hasAnnotations filter
    if (filters.value.hasAnnotations !== null) {
      if (filters.value.hasAnnotations) {
        filtered = filtered.filter(c => c.annotationsCount > 0)
      } else {
        filtered = filtered.filter(c => c.annotationsCount === 0)
      }
    }

    // Apply unansweredOnly filter
    if (filters.value.unansweredOnly) {
      filtered = filtered.filter(c => c.unansweredCount > 0)
    }

    return filtered
  }

  async function updateClaimStatus(claimId: number, status: ClaimStatus): Promise<void> {
    loading.value = true
    error.value = null

    try {
      await $fetch(`/api/claims/${claimId}/status`, {
        method: 'PUT',
        body: { status },
      })

      // Update local state
      const index = claims.value.findIndex(c => c.id === claimId)
      if (index !== -1) {
        claims.value[index] = {
          ...claims.value[index],
          status,
          updatedAt: new Date().toISOString(),
        }
      }
    } catch (err: any) {
      error.value = err.statusMessage || 'Failed to update claim status'
      throw err
    } finally {
      loading.value = false
    }
  }

  return {
    claims,
    loading,
    error,
    filters,
    fetchClaims,
    applyFilters,
    updateClaimStatus,
  }
}
