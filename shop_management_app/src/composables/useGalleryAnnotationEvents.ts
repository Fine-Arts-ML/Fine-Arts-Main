// Composable for gallery-image level SSE events
// Used by the thread list view to receive badge updates for ALL threads of an image

import { ref, onUnmounted, type Ref } from 'vue'

export function useGalleryAnnotationEvents(galleryId: Ref<number>, imageId: Ref<number>) {
  const isConnected = ref(false)
  const lastMessage = ref<any>(null)
  const lastDeleted = ref<any>(null)
  let eventSource: EventSource | null = null

  function connect() {
    if (!galleryId.value || !imageId.value || eventSource) return

    eventSource = new EventSource(`/api/galleries/${galleryId.value}/images/${imageId.value}/annotations/events`)

    eventSource.onopen = () => {
      isConnected.value = true
      console.log(`[SSE-gallery] Connected to gallery ${galleryId.value} image ${imageId.value}`)
    }

    eventSource.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data)
        if (data.type === 'connected') {
          return // Initial connection event, ignore
        }
        if (data.type === 'new_message') {
          lastMessage.value = data
          console.log(`[SSE-gallery] Received new message event for gallery ${galleryId.value} image ${imageId.value}`)
        }
        if (data.type === 'message_deleted') {
          lastDeleted.value = data
          console.log(`[SSE-gallery] Received message_deleted event for gallery ${galleryId.value} image ${imageId.value}, message ${data.messageId}`)
        }
      } catch (e) {
        console.error('[SSE-gallery] Failed to parse event:', e)
      }
    }

    eventSource.onerror = () => {
      isConnected.value = false
      console.log('[SSE-gallery] Connection error, will auto-reconnect')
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
    lastMessage,
    lastDeleted,
    connect,
    disconnect,
  }
}