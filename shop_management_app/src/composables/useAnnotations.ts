// Composable for managing annotations and annotation messages
import type { AnnotationThread, AnnotationMessageWithUser } from '@/lib/annotations-schema'

export interface UseAnnotationsReturn {
  annotations: Ref<AnnotationThread[]>
  loading: Ref<boolean>
  error: Ref<string | null>
  fetchAnnotations: () => Promise<AnnotationThread[]>
  createAnnotation: (message: string) => Promise<AnnotationThread>
  addMessage: (annotationId: number, message: string) => Promise<AnnotationMessageWithUser>
  editAnnotation: (annotationId: number, message: string) => Promise<AnnotationThread>
  editMessage: (annotationId: number, messageId: number, message: string) => Promise<AnnotationMessageWithUser>
  isEditable: (item: { createdAt: string }) => boolean
  getTimeRemaining: (item: { createdAt: string }) => string
}

export function useAnnotations(galleryId: Ref<number>, imageId: Ref<number>, bootstrapAnnotationId?: Ref<number> | number): UseAnnotationsReturn {
  const annotations = ref<AnnotationThread[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)

  const EDIT_WINDOW_HOURS = 12

  // Resolve the bootstrap annotation ID (for admin modal usage where we start from an annotation ID)
  function getBootstrapId(): number {
    if (!bootstrapAnnotationId) return 0
    return typeof bootstrapAnnotationId === 'number' ? bootstrapAnnotationId : bootstrapAnnotationId.value
  }

  async function fetchAnnotations(): Promise<AnnotationThread[]> {
    // If we have gallery+image context, use the standard gallery endpoint
    if (imageId.value) {
      loading.value = true
      error.value = null

      try {
        const result = await $fetch<AnnotationThread[]>(
          `/api/galleries/${galleryId.value}/images/${imageId.value}/annotations`
        )
        annotations.value = result
        return result
      } catch (err: any) {
        error.value = err.statusMessage || 'Failed to fetch annotations'
        return []
      } finally {
        loading.value = false
      }
    }

    // Fallback: bootstrap from an annotation ID (admin modal flow)
    const bootstrapId = getBootstrapId()
    if (!bootstrapId) return []

    loading.value = true
    error.value = null

    try {
      // Fetch the single thread to learn its galleryId/fileId AND its starting user
      const thread = await $fetch<any>(`/api/annotations/${bootstrapId}`)
      // Now fetch all threads for that gallery+image
      const result = await $fetch<AnnotationThread[]>(
        `/api/galleries/${thread.galleryId}/images/${Number(thread.fileId)}/annotations`
      )
      // Filter to only threads started by the SAME user as the bootstrap thread.
      // The admin dashboard groups by guest, so a reply action for one guest must
      // not show threads from other guests on the same image.
      const filtered = thread.initialUserId
        ? result.filter((t: any) => t.initialUserId === thread.initialUserId)
        : result
      annotations.value = filtered
      return filtered
    } catch (err: any) {
      error.value = err.statusMessage || 'Failed to fetch annotations'
      return []
    } finally {
      loading.value = false
    }
  }

  async function createAnnotation(message: string): Promise<AnnotationThread> {
    if (!imageId.value) {
      throw new Error('imageId is required')
    }

    loading.value = true
    error.value = null

    try {
      const result = await $fetch<AnnotationThread>(
        `/api/galleries/${galleryId.value}/images/${imageId.value}/annotations`,
        { method: 'POST', body: { message } }
      )
      annotations.value.push(result)
      return result
    } catch (err: any) {
      error.value = err.statusMessage || 'Failed to create annotation'
      throw err
    } finally {
      loading.value = false
    }
  }

  async function addMessage(annotationId: number, message: string): Promise<AnnotationMessageWithUser> {
    loading.value = true
    error.value = null

    try {
      const result = await $fetch<AnnotationMessageWithUser>(
        `/api/annotations/${annotationId}/messages`,
        { method: 'POST', body: { message } }
      )

      // Update local state - add message to the thread
      const thread = annotations.value.find(a => a.id === annotationId)
      if (thread) {
        thread.messages.push(result)
        thread.messageCount = thread.messages.length
        thread.lastMessageAt = result.createdAt
        thread.hasUnanswered = false
      }

      return result
    } catch (err: any) {
      error.value = err.statusMessage || 'Failed to add message'
      throw err
    } finally {
      loading.value = false
    }
  }

  async function editAnnotation(annotationId: number, message: string): Promise<AnnotationThread> {
    loading.value = true
    error.value = null

    try {
      const result = await $fetch<AnnotationThread>(
        `/api/annotations/${annotationId}`,
        { method: 'PUT', body: { message } }
      )

      // Update local state
      const index = annotations.value.findIndex(a => a.id === annotationId)
      if (index !== -1) {
        annotations.value[index] = result
      }

      return result
    } catch (err: any) {
      error.value = err.statusMessage || 'Failed to edit annotation'
      throw err
    } finally {
      loading.value = false
    }
  }

  async function editMessage(annotationId: number, messageId: number, message: string): Promise<AnnotationMessageWithUser> {
    loading.value = true
    error.value = null

    try {
      const result = await $fetch<AnnotationMessageWithUser>(
        `/api/annotations/${annotationId}/messages/${messageId}`,
        { method: 'PUT', body: { message } }
      )

      // Update local state
      const thread = annotations.value.find(a => a.id === annotationId)
      if (thread) {
        const msgIndex = thread.messages.findIndex(m => m.id === messageId)
        if (msgIndex !== -1) {
          thread.messages[msgIndex] = result
        }
      }

      return result
    } catch (err: any) {
      error.value = err.statusMessage || 'Failed to edit message'
      throw err
    } finally {
      loading.value = false
    }
  }

  function isEditable(item: { createdAt: string }): boolean {
    const created = new Date(item.createdAt)
    const now = new Date()
    const hoursElapsed = (now.getTime() - created.getTime()) / (1000 * 60 * 60)
    return hoursElapsed <= EDIT_WINDOW_HOURS
  }

  function getTimeRemaining(item: { createdAt: string }): string {
    const created = new Date(item.createdAt)
    const now = new Date()
    const remainingMs = (EDIT_WINDOW_HOURS * 60 * 60 * 1000) - (now.getTime() - created.getTime())
    
    if (remainingMs <= 0) return '0m'
    
    const hours = Math.floor(remainingMs / (1000 * 60 * 60))
    const minutes = Math.floor((remainingMs % (1000 * 60 * 60)) / (1000 * 60))
    
    if (hours > 0) return `${hours}h ${minutes}m`
    return `${minutes}m`
  }

  return {
    annotations,
    loading,
    error,
    fetchAnnotations,
    createAnnotation,
    addMessage,
    editAnnotation,
    editMessage,
    isEditable,
    getTimeRemaining,
  }
}
