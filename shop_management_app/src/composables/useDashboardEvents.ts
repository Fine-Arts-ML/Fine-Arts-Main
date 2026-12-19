// Composable for the Annotations & Interest dashboard SSE
// Receives targeted counter updates (annotation_unread_delta) so the unread
// counter updates without refetching the entire activity list.
//
// The endpoint is configurable so the guest "My Activity" dashboard can reuse
// the exact same event contract against /api/my-activity/events.

import { ref, onUnmounted } from 'vue'

export interface ThreadCountEvent {
  type: 'annotation_unread_delta' | 'thread_read' | 'message_deleted' | 'thread_resolved'
  annotationId: number
  galleryId: number
  fileId: number
  threadUserId: number
  viewerId: number
  // Authoritative unread count for THIS viewer (computed server-side from
  // bre_annotation_reads). Clients should SET the counter to this value,
  // not increment/decrement it.
  unreadCount: number
}

export function useDashboardEvents(
  onThreadCount: (event: ThreadCountEvent) => void,
  url: string = '/api/annotations-interest/events'
) {
  const isConnected = ref(false)
  let eventSource: EventSource | null = null

  function connect() {
    if (eventSource) return

    eventSource = new EventSource(url)

    eventSource.onopen = () => {
      isConnected.value = true
      console.log('[SSE-dashboard] Connected')
    }

    eventSource.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data)
        if (data.type === 'connected') {
          return // Initial connection event, ignore
        }
        if (
          data.type === 'annotation_unread_delta' ||
          data.type === 'thread_read' ||
          data.type === 'new_message' ||
          data.type === 'message_deleted' ||
          data.type === 'thread_resolved'
        ) {
          onThreadCount(data as any)
        }
      } catch (e) {
        console.error('[SSE-dashboard] Failed to parse event:', e)
      }
    }

    eventSource.onerror = () => {
      isConnected.value = false
      console.log('[SSE-dashboard] Connection error, will auto-reconnect')
    }
  }

  function disconnect() {
    if (eventSource) {
      eventSource.close()
      eventSource = null
      isConnected.value = false
    }
  }

  onUnmounted(() => {
    disconnect()
  })

  return {
    isConnected,
    connect,
    disconnect,
  }
}