// Guest ⇄ Gallery access directory.
//
// The existing useGalleryAccess composable is per-gallery ("who is in THIS gallery").
// This one is the inverse: "what is THIS guest in?", which is what an operator needs
// once more than one user is registered.
//
// Both access sources are surfaced (see server/utils/galleryAccessLookup.ts):
//   'granted'    — a bre_gallery_access row; revocable from the Access panel
//   'allow-list' — allowed_gallery_ids only; NOT revocable from the UI

export type AccessSource = 'granted' | 'allow-list'

export interface GuestGalleryLink {
  id: number
  name: string
  isActive: boolean
  source: AccessSource
  grantedAt: string | null
}

export interface GuestAccessEntry {
  userId: number
  uid: string
  displayName: string
  isActive: boolean
  galleryCount: number
  grantedCount: number
  allowListCount: number
  galleries: GuestGalleryLink[]
}

export interface GuestAccessResponse {
  guests: GuestAccessEntry[]
  total: number
  totals: {
    guests: number
    grants: number
    allowListOnly: number
  }
}

export function useGalleryAccessDirectory(options: { galleryId?: number } = {}) {
  const guests = ref<GuestAccessEntry[]>([])
  const totals = ref({ guests: 0, grants: 0, allowListOnly: 0 })
  const loading = ref(false)
  const error = ref<string | null>(null)
  const searchQuery = ref('')

  // Debounce handle — typing in the search box must not fire a request per keystroke.
  let debounceTimer: ReturnType<typeof setTimeout> | null = null

  /**
   * Fetch the directory. `search` matches guest display name, uid OR any gallery
   * name, so an operator can start from either side.
   *
   * `galleryId` narrows the whole directory to one gallery (the endpoint applies it
   * before searching, so a gallery-name search inside a narrowed view stays consistent).
   */
  async function fetchGuestAccess(search?: string): Promise<GuestAccessEntry[]> {
    loading.value = true
    error.value = null
    try {
      const params: Record<string, string> = {}
      const term = (search ?? searchQuery.value).trim()
      if (term) params.search = term
      if (options.galleryId) params.galleryId = String(options.galleryId)

      const response = await $fetch<GuestAccessResponse>('/api/galleries/guest-access', {
        query: params,
      })

      guests.value = response.guests
      totals.value = response.totals
      return response.guests
    } catch (e: any) {
      error.value = e?.statusMessage || e?.message || 'Failed to fetch guest access'
      guests.value = []
      return []
    } finally {
      loading.value = false
    }
  }

  /** Search with a short debounce, for the text input. */
  function searchGuestAccess(term: string) {
    if (debounceTimer) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => {
      void fetchGuestAccess(term)
    }, 250)
  }

  /** Guests that touch at least one gallery. */
  const guestsWithAccess = computed(() =>
    guests.value.filter((g: GuestAccessEntry) => g.galleryCount > 0)
  )

  function reset() {
    guests.value = []
    totals.value = { guests: 0, grants: 0, allowListOnly: 0 }
    error.value = null
    searchQuery.value = ''
  }

  onScopeDispose(() => {
    if (debounceTimer) clearTimeout(debounceTimer)
  })

  return {
    guests,
    totals,
    loading,
    error,
    searchQuery,
    guestsWithAccess,
    fetchGuestAccess,
    searchGuestAccess,
    reset,
  }
}