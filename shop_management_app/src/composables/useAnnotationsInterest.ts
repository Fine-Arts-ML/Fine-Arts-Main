// Composable for the Annotations & Interest Dashboard
import type { ActivityItem, GuestInfo, ClaimStatus } from '@/lib/annotations-schema'

export interface UseAnnotationsInterestReturn {
  activity: Ref<ActivityItem[]>
  guests: Ref<GuestInfo[]>
  loading: Ref<boolean>
  error: Ref<string | null>
  filters: Ref<{
    galleryId: number | null
    guestId: number | null
    status: ClaimStatus | 'all'
    type: 'all' | 'like' | 'claim' | 'annotation'
    hasAnnotations: boolean | null
    unansweredOnly: boolean
    showResolved: boolean
  }>
  stats: {
    totalLikes: ComputedRef<number>
    pendingClaims: ComputedRef<number>
    claimedClaims: ComputedRef<number>
    declinedClaims: ComputedRef<number>
    unansweredAnnotations: ComputedRef<number>
    totalActivity: ComputedRef<number>
  }
  fetchActivity: () => Promise<void>
  fetchGuests: () => Promise<void>
  replyToAnnotation: (annotationId: number, message: string) => Promise<void>
  markAllRead: () => Promise<void>
  resetFilters: () => void
}

export function useAnnotationsInterest(): UseAnnotationsInterestReturn {
  const activity = ref<ActivityItem[]>([])
  const guests = ref<GuestInfo[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)

  const filters = ref({
    galleryId: null as number | null,
    guestId: null as number | null,
    status: 'all' as ClaimStatus | 'all',
    type: 'all' as 'all' | 'like' | 'claim' | 'annotation',
    hasAnnotations: null as boolean | null,
    unansweredOnly: false,
    showResolved: false,
  })

  // Stats computed properties — count rows that contain the respective types/statuses
  const stats = computed(() => {
    const act = activity.value
    return {
      totalLikes: computed(() =>
        act.filter(a => a.types.includes('like')).length
      ),
      pendingClaims: computed(() =>
        act.filter(a =>
          a.types.includes('claim') && a.claimStatuses.includes('pending')
        ).length
      ),
      claimedClaims: computed(() =>
        act.filter(a =>
          a.types.includes('claim') && a.claimStatuses.includes('claimed')
        ).length
      ),
      declinedClaims: computed(() =>
        act.filter(a =>
          a.types.includes('claim') && a.claimStatuses.includes('declined')
        ).length
      ),
      unansweredAnnotations: computed(() =>
        act.reduce((sum, a) => sum + (a.unansweredCount || 0), 0)
      ),
      totalActivity: computed(() => act.length),
    }
  })

  async function fetchActivity(): Promise<void> {
    loading.value = true
    error.value = null

    try {
      const params: Record<string, string | number> = {
        type: filters.value.type,
        status: filters.value.status,
        unansweredOnly: String(filters.value.unansweredOnly),
        // 'false' (default) = active threads only; 'true' = archived/resolved only
        resolved: String(filters.value.showResolved),
      }

      if (filters.value.galleryId) {
        params.galleryId = filters.value.galleryId
      }

      if (filters.value.guestId) {
        params.guestId = filters.value.guestId
      }

      if (filters.value.hasAnnotations !== null) {
        params.hasAnnotations = String(filters.value.hasAnnotations)
      }

      const result = await $fetch<any[]>('/api/annotations-interest/activity', {
        params,
      })

      // Map raw DB rows to ActivityItem interface
      // NOTE: aggregated rows use 'id' as the latest createdAt timestamp
      activity.value = result.map((row: any) => ({
        id: Number(row.id ?? 0),
        types: (row.types || row.activityTypes || []) as ('like' | 'claim' | 'annotation')[],
        claimStatuses: (row.claimStatuses || []) as ('pending' | 'claimed' | 'declined')[],
        galleryId: Number(row.galleryId),
        galleryName: row.galleryName || '',
        fileId: Number(row.fileId),
        fileName: row.fileName || '',
        previewUrl: row.previewUrl || '',
        userId: Number(row.userId),
        userName: row.userName || '',
        displayName: row.displayName || '',
        companyName: row.companyName || null,
        annotationsCount: Number(row.annotationsCount || 0),
        unansweredCount: Number(row.unansweredCount || 0),
        claimIds: (row.claimIds || []) as number[],
        latestCreatedAt: row.latestCreatedAt || row.createdAt || new Date().toISOString(),
        createdAt: row.latestCreatedAt || row.createdAt || new Date().toISOString(),
        lastAnnotationAt: row.lastAnnotationAt || null,
      }))
    } catch (err: any) {
      error.value = err.statusMessage || 'Failed to fetch activity'
      console.error('[useAnnotationsInterest] Failed to fetch activity:', err)
    } finally {
      loading.value = false
    }
  }

  async function fetchGuests(): Promise<void> {
    try {
      const params: Record<string, string | number> = {}

      if (filters.value.galleryId) {
        params.galleryId = filters.value.galleryId
      }

      const result = await $fetch<GuestInfo[]>('/api/annotations-interest/guests', {
        params,
      })

      guests.value = result.map((row: any) => ({
        userId: Number(row.userId),
        userName: row.userName || '',
        displayName: row.displayName || '',
        activityCount: Number(row.activityCount || 0),
      }))
    } catch (err: any) {
      console.error('[useAnnotationsInterest] Failed to fetch guests:', err)
    }
  }

  async function replyToAnnotation(annotationId: number, message: string): Promise<void> {
    loading.value = true
    error.value = null

    try {
      await $fetch('/api/annotations-interest/reply', {
        method: 'POST',
        body: { annotationId, message },
      })

      // Refetch activity to update the list
      await fetchActivity()
    } catch (err: any) {
      error.value = err.statusMessage || 'Failed to send reply'
      console.error('[useAnnotationsInterest] Failed to send reply:', err)
      throw err
    } finally {
      loading.value = false
    }
  }

  async function markAllRead(): Promise<void> {
    loading.value = true
    error.value = null

    try {
      const body: Record<string, number | null> = {}
      if (filters.value.galleryId) {
        body.galleryId = filters.value.galleryId
      }
      if (filters.value.guestId) {
        body.guestId = filters.value.guestId
      }

      await $fetch('/api/annotations-interest/mark-read', {
        method: 'POST',
        body,
      })

      await fetchActivity()
    } catch (err: any) {
      error.value = err.statusMessage || 'Failed to mark all as read'
      console.error('[useAnnotationsInterest] Failed to mark all as read:', err)
    } finally {
      loading.value = false
    }
  }

  function resetFilters(): void {
    filters.value = {
      galleryId: null,
      guestId: null,
      status: 'all',
      type: 'all',
      hasAnnotations: null,
      unansweredOnly: false,
    }
  }

  return {
    activity,
    guests,
    loading,
    error,
    filters,
    stats,
    fetchActivity,
    fetchGuests,
    replyToAnnotation,
    markAllRead,
    resetFilters,
  }
}
