// Composable for SSE-based annotation thread events
// Manages EventSource lifecycle and reactivity

import { ref, onUnmounted, watch, type Ref } from 'vue'

export function useAnnotationEvents(annotationId: Ref<number> | (() => number)) {
  const isConnected = ref(false)
  const lastMessage = ref<any>(null)
  const lastDeleted = ref<any>(null)
  const lastResolved = ref<any>(null)
  let eventSource: EventSource | null = null

  function getId(): number {
    return typeof annotationId === 'function' ? annotationId() : annotationId.value
  }

  function connect() {
    const id = getId()
    if (!id || eventSource) return

    eventSource = new EventSource(`/api/annotations/${id}/events`)

    eventSource.onopen = () => {
      isConnected.value = true
      console.log(`[SSE] Connected to annotation ${id}`)
    }

    eventSource.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data)
        if (data.type === 'connected') {
          return // Initial connection event, ignore
        }
        if (data.type === 'new_message') {
          lastMessage.value = data.message
          console.log(`[SSE] Received new message for annotation ${id}`)
        }
        if (data.type === 'message_deleted') {
          lastDeleted.value = data
          console.log(`[SSE] Received message_deleted for annotation ${id}, message ${data.messageId}`)
        }
        if (data.type === 'thread_resolved') {
          lastResolved.value = data
          console.log(`[SSE] Received thread_resolved for annotation ${id}`)
        }
      } catch (e) {
        console.error('[SSE] Failed to parse event:', e)
      }
    }

    eventSource.onerror = () => {
      isConnected.value = false
      // EventSource auto-reconnects, but we can log it
      console.log('[SSE] Connection error, will auto-reconnect')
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
    lastResolved,
    connect,
    disconnect,
  }
}