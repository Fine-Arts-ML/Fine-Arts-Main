// Composable for managing annotations and annotation messages
import type { AnnotationThread, AnnotationMessageWithUser } from '@/lib/annotations-schema'

export interface UseAnnotationsReturn {
  annotations: Ref<AnnotationThread[]>
  loading: Ref<boolean>
  error: Ref<string | null>
  fetchAnnotations: (resolvedFilter?: 'false' | 'true' | 'all') => Promise<AnnotationThread[]>
  createAnnotation: (message: string) => Promise<AnnotationThread>
  addMessage: (annotationId: number, message: string) => Promise<AnnotationMessageWithUser>
  deleteMessage: (annotationId: number, messageId: number) => Promise<void>
  resolveAnnotation: (annotationId: number) => Promise<void>
  editAnnotation: (annotationId: number, message: string) => Promise<AnnotationThread>
  editMessage: (annotationId: number, messageId: number, message: string) => Promise<AnnotationMessageWithUser>
  isEditable: (item: { createdAt: string }) => boolean
  isDeletable: (item: { createdAt: string }) => boolean
  getTimeRemaining: (item: { createdAt: string }) => string
}

export function useAnnotations(galleryId: Ref<number>, imageId: Ref<number>, bootstrapAnnotationId?: Ref<number> | number): UseAnnotationsReturn {
  const annotations = ref<AnnotationThread[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)

  // Messages can only be edited within 2 minutes of creation (backend enforces
  // the same rule in messages/[messageId].put.ts). Annotation threads may
  // contain critical licensing discussions — nobody should be able to alter
  // their own messages long after posting.
  const EDIT_WINDOW_MINUTES = 2

  // Resolve the bootstrap annotation ID (for admin modal usage where we start from an annotation ID)
  function getBootstrapId(): number {
    if (!bootstrapAnnotationId) return 0
    return typeof bootstrapAnnotationId === 'number' ? bootstrapAnnotationId : bootstrapAnnotationId.value
  }

  /**
   * Fetch annotation threads for a gallery+image context.
   * @param resolvedFilter 'false' (default) = active threads only, 'true' = archived only, 'all' = both
   */
  async function fetchAnnotations(resolvedFilter: 'false' | 'true' | 'all' = 'false'): Promise<AnnotationThread[]> {
    // If we have gallery+image context, use the standard gallery endpoint
    if (imageId.value) {
      loading.value = true
      error.value = null

      try {
        const result = await $fetch<AnnotationThread[]>(
          `/api/galleries/${galleryId.value}/images/${imageId.value}/annotations`,
          { params: { resolved: resolvedFilter } }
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
      // Now fetch all threads for that gallery+image (archived bootstrap → include resolved)
      const result = await $fetch<AnnotationThread[]>(
        `/api/galleries/${thread.galleryId}/images/${Number(thread.fileId)}/annotations`,
        { params: { resolved: resolvedFilter === 'false' && !thread.isResolved ? 'false' : 'all' } }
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

      // Update local state — MERGE at the thread level (do not wholesale
      // replace): the PUT response may omit fields the local copy already
      // has, and replacing would strip them (Vue prop warnings / blank UI).
      const index = annotations.value.findIndex(a => a.id === annotationId)
      if (index !== -1) {
        annotations.value[index] = { ...annotations.value[index], ...result }
      }

      return result
    } catch (err: any) {
      error.value = err.statusMessage || 'Failed to edit annotation'
      throw err
    } finally {
      loading.value = false
    }
  }

  async function deleteMessage(annotationId: number, messageId: number): Promise<void> {
    loading.value = true
    error.value = null

    try {
      await $fetch(
        `/api/annotations/${annotationId}/messages/${messageId}`,
        { method: 'DELETE' }
      )

      // Update local state - remove the message from the thread
      const thread = annotations.value.find(a => a.id === annotationId)
      if (thread) {
        const msgIndex = thread.messages.findIndex(m => m.id === messageId)
        if (msgIndex !== -1) {
          thread.messages.splice(msgIndex, 1)
          thread.messageCount = thread.messages.length
        }
      }
    } catch (err: any) {
      error.value = err.statusMessage || 'Failed to delete message'
      throw err
    } finally {
      loading.value = false
    }
  }

  async function resolveAnnotation(annotationId: number): Promise<void> {
    loading.value = true
    error.value = null

    try {
      await $fetch(
        `/api/annotations/${annotationId}/resolve`,
        { method: 'POST' }
      )

      // Update local state — mark the thread as resolved
      const thread = annotations.value.find(a => a.id === annotationId)
      if (thread) {
        thread.isResolved = true
        thread.resolvedAt = new Date().toISOString()
      }
    } catch (err: any) {
      error.value = err.statusMessage || 'Failed to resolve thread'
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

      // Update local state — MERGE into the existing message instead of
      // replacing it: the PUT response may omit fields the client already
      // has (e.g. userName/displayName), and a wholesale replacement would
      // strip them and produce Vue prop warnings / blank author info.
      const thread = annotations.value.find(a => a.id === annotationId)
      if (thread) {
        const msgIndex = thread.messages.findIndex(m => m.id === messageId)
        if (msgIndex !== -1) {
          thread.messages[msgIndex] = { ...thread.messages[msgIndex], ...result }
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
    const minutesElapsed = (now.getTime() - created.getTime()) / (1000 * 60)
    return minutesElapsed <= EDIT_WINDOW_MINUTES
  }

  /** Whether the message is still within the 2-minute delete window. */
  function isDeletable(item: { createdAt: string }): boolean {
    return isEditable(item)
  }

  function getTimeRemaining(item: { createdAt: string }): string {
    const created = new Date(item.createdAt)
    const now = new Date()
    const remainingMs = (EDIT_WINDOW_MINUTES * 60 * 1000) - (now.getTime() - created.getTime())

    if (remainingMs <= 0) return '0m'

    const minutes = Math.floor(remainingMs / (1000 * 60))
    const seconds = Math.floor((remainingMs % (1000 * 60)) / 1000)
    return `${minutes}m ${seconds}s`
  }

  return {
    annotations,
    loading,
    error,
    fetchAnnotations,
    createAnnotation,
    addMessage,
    deleteMessage,
    resolveAnnotation,
    editAnnotation,
    editMessage,
    isEditable,
    isDeletable,
    getTimeRemaining,
  }
}
