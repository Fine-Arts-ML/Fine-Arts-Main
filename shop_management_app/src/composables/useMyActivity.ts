// Composable for the guest "My Activity" dashboard.
// Fetches the guest's own likes, claims and annotation-thread messages plus
// the summary counters. All data is scoped server-side to the calling guest.
import { ref, computed } from 'vue'
import type { ClaimStatus } from '@/lib/annotations-schema'

export interface MyActivitySummary {
  totalLikes: number
  pendingClaims: number
  claimedClaims: number
  declinedClaims: number
  unreadMessages: number
  threads: number
}

export interface MyMessageThread {
  annotationId: number
  galleryId: number
  galleryName: string
  fileId: number
  fileName: string
  previewUrl: string
  threadUserId: number
  messageCount: number
  lastMessageAt: string | null
  unreadCount: number
  myLastReadAt: string | null
  latestMessage: {
    id: number
    userId: number
    displayName: string
    message: string
    createdAt: string | null
  } | null
}

export interface MyClaim {
  id: number
  galleryId: number
  galleryName: string
  fileId: number
  fileName: string
  previewUrl: string
  status: ClaimStatus
  createdAt: string | null
  updatedAt: string | null
  resolvedAt: string | null
}

export interface MyLike {
  id: number
  galleryId: number
  galleryName: string
  fileId: number
  fileName: string
  previewUrl: string
  createdAt: string | null
}

export function useMyActivity() {
  const summary = ref<MyActivitySummary>({
    totalLikes: 0,
    pendingClaims: 0,
    claimedClaims: 0,
    declinedClaims: 0,
    unreadMessages: 0,
    threads: 0,
  })
  const messages = ref<MyMessageThread[]>([])
  const claims = ref<MyClaim[]>([])
  const likes = ref<MyLike[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)

  const filters = ref({
    galleryId: null as number | null,
    claimStatus: 'all' as ClaimStatus | 'all',
    unreadOnly: false,
  })

  const hasUnread = computed(() => summary.value.unreadMessages > 0)

  async function fetchSummary(): Promise<void> {
    try {
      const result = await $fetch<MyActivitySummary>('/api/my-activity/summary')
      summary.value = result
    } catch (err: any) {
      console.error('[useMyActivity] Failed to fetch summary:', err)
    }
  }

  async function fetchMessages(): Promise<void> {
    loading.value = true
    error.value = null
    try {
      const params: Record<string, string | number> = {}
      if (filters.value.galleryId) params.galleryId = filters.value.galleryId
      if (filters.value.unreadOnly) params.unreadOnly = 'true'

      const result = await $fetch<MyMessageThread[]>('/api/my-activity/messages', { params })
      messages.value = result
    } catch (err: any) {
      error.value = err.statusMessage || 'Failed to fetch messages'
      console.error('[useMyActivity] Failed to fetch messages:', err)
    } finally {
      loading.value = false
    }
  }

  async function fetchClaims(): Promise<void> {
    try {
      const params: Record<string, string | number> = {}
      if (filters.value.galleryId) params.galleryId = filters.value.galleryId
      if (filters.value.claimStatus !== 'all') params.status = filters.value.claimStatus

      const result = await $fetch<MyClaim[]>('/api/my-activity/claims', { params })
      claims.value = result
    } catch (err: any) {
      console.error('[useMyActivity] Failed to fetch claims:', err)
    }
  }

  async function fetchLikes(): Promise<void> {
    try {
      const params: Record<string, string | number> = {}
      if (filters.value.galleryId) params.galleryId = filters.value.galleryId

      const result = await $fetch<MyLike[]>('/api/my-activity/likes', { params })
      likes.value = result
    } catch (err: any) {
      console.error('[useMyActivity] Failed to fetch likes:', err)
    }
  }

  async function fetchAll(): Promise<void> {
    await Promise.all([fetchSummary(), fetchMessages(), fetchClaims(), fetchLikes()])
  }

  function resetFilters(): void {
    filters.value = { galleryId: null, claimStatus: 'all', unreadOnly: false }
  }

  /** Apply an authoritative unread count pushed over SSE (SET, not increment). */
  function applyUnreadCount(annotationId: number, unreadCount: number): void {
    const row = messages.value.find((m) => m.annotationId === annotationId)
    if (row) {
      row.unreadCount = unreadCount
      summary.value.unreadMessages = messages.value.reduce((sum, m) => sum + (m.unreadCount || 0), 0)
    }
  }

  /**
   * Apply a `new_message` event pushed over SSE for the chat list.
   * Updates the thread's preview, message count, ordering and unread badge
   * in place — no full list refetch, so the list doesn't jump under the user.
   *
   * @param event { annotationId, galleryId, fileId, message }
   * @param currentUserId the sender's user id (their own messages don't count as unread)
   */
  function applyNewMessage(
    event: { annotationId: number; galleryId?: number; fileId?: number; message: any },
    currentUserId?: number
  ): void {
    const { annotationId, message } = event
    if (!message) return

    const idx = messages.value.findIndex((m) => m.annotationId === annotationId)
    if (idx === -1) {
      // Thread not in the list yet — refetch so it appears
      void fetchMessages()
      return
    }

    const row = messages.value[idx]
    const isMine = currentUserId !== undefined && Number(message.userId) === Number(currentUserId)

    // Update preview + count
    row.latestMessage = {
      id: Number(message.id),
      userId: Number(message.userId),
      displayName: message.displayName || message.userName || '',
      message: message.message || '',
      createdAt: message.createdAt || null,
    }
    row.messageCount += 1
    row.lastMessageAt = message.createdAt || row.lastMessageAt

    // Unread: messages from OTHERS count as unread. The server also pushes the
    // authoritative count via applyUnreadCount (SET), which corrects this local
    // bump immediately afterwards — no drift.
    if (!isMine) {
      row.unreadCount += 1
      summary.value.unreadMessages = messages.value.reduce((sum, m) => sum + (m.unreadCount || 0), 0)
    }

    // Move the thread to the top (newest activity first)
    const [moved] = messages.value.splice(idx, 1)
    messages.value.unshift(moved)
  }

  return {
    summary,
    messages,
    claims,
    likes,
    loading,
    error,
    filters,
    hasUnread,
    fetchSummary,
    fetchMessages,
    fetchClaims,
    fetchLikes,
    fetchAll,
    resetFilters,
    applyUnreadCount,
    applyNewMessage,
  }
}