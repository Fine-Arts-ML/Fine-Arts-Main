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
  /** All thread ids in this aggregated conversation (newest first). */
  annotationIds: number[]
  /** Number of threads aggregated into this row (>1 = multi-thread group). */
  threadCount: number
  galleryId: number
  galleryName: string
  fileId: number
  fileName: string
  previewUrl: string
  threadUserId: number
  messageCount: number
  lastMessageAt: string | null
  unreadCount: number
  /** Per-thread unread counts (parallel to annotationIds) for SSE corrections. */
  perThreadUnread?: number[]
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
      // Active threads only — archived threads are fetched separately via the
      // Archived tab (resolved=true param)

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

  /**
   * Apply an authoritative unread count pushed over SSE (SET, not increment).
   * Rows are aggregated per (gallery, file, thread owner), so the event's
   * thread may be one of several threads in the row — adjust the row's
   * aggregate by the per-thread delta.
   */
  function applyUnreadCount(annotationId: number, unreadCount: number): void {
    const row = messages.value.find((m) =>
      m.annotationId === annotationId || (m.annotationIds || []).includes(annotationId)
    )
    if (row) {
      const idx = row.annotationId === annotationId
        ? 0
        : (row.annotationIds || []).indexOf(annotationId)
      const delta = unreadCount - (row.perThreadUnread?.[idx] ?? 0)
      if (!row.perThreadUnread) row.perThreadUnread = (row.annotationIds || []).map((_, i) => (i === 0 ? row.unreadCount : 0))
      row.perThreadUnread[idx] = unreadCount
      row.unreadCount = row.perThreadUnread.reduce((s, c) => s + c, 0)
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

    // Aggregated rows: the event's thread may be one of several threads in
    // the row — match by the row's primary annotationId OR its member list.
    const idx = messages.value.findIndex(
      (m) => m.annotationId === annotationId || (m.annotationIds || []).includes(annotationId)
    )
    if (idx === -1) {
      // Thread not in the list yet — refetch so it appears
      void fetchMessages()
      return
    }

    const row = messages.value[idx]!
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
    if (moved) messages.value.unshift(moved)
  }

  /**
   * Apply a `message_deleted` event pushed over SSE.
   * If the deleted message is the thread's latest preview, the preview/count
   * can't be recomputed client-side — refetch the list (same escape hatch as
   * applyNewMessage for unknown threads). Otherwise the row is unaffected
   * (the authoritative unread counters arrive separately via
   * applyUnreadCount).
   *
   * @param event { annotationId, messageId }
   */
  function applyMessageDeleted(event: { annotationId: number; messageId: number }): void {
    const row = messages.value.find(
      (m) => m.annotationId === event.annotationId || (m.annotationIds || []).includes(event.annotationId)
    )
    if (!row) return
    if (row.latestMessage && Number(row.latestMessage.id) === Number(event.messageId)) {
      // The deleted message is the preview — refetch to get the new latest
      void fetchMessages()
    }
    // Otherwise: row preview/count unaffected locally; unread counters are
    // corrected by the authoritative annotation_unread_delta push.
  }

  /**
   * Apply a `thread_resolved` event: remove the resolved thread's row from
   * the active chat list (it moves to the archive). If the row aggregates
   * multiple threads and only one was resolved, refetch to get the updated
   * aggregation.
   */
  function applyThreadResolved(annotationId: number): void {
    const idx = messages.value.findIndex(
      (m) => m.annotationId === annotationId || (m.annotationIds || []).includes(annotationId)
    )
    if (idx === -1) return

    const row = messages.value[idx]!
    if (row.threadCount > 1) {
      // Aggregated row — refetch to recompute the group without the resolved thread
      void fetchMessages()
    } else {
      // Single-thread row — remove it
      messages.value.splice(idx, 1)
      summary.value.threads = Math.max(0, summary.value.threads - 1)
    }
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
    applyMessageDeleted,
    applyThreadResolved,
  }
}