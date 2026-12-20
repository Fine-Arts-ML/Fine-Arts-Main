// Composable for managing likes on gallery images
import type { Like, LikeWithUser } from '@/lib/annotations-schema'

export interface UseLikesReturn {
  likes: Ref<LikeWithUser[]>
  loading: Ref<boolean>
  error: Ref<string | null>
  fetchLikes: () => Promise<LikeWithUser[]>
  toggleLike: (fileId?: number) => Promise<{ liked: boolean; id?: number; fileId?: number; userId?: number; createdAt?: string }>
  removeLike: (fileId?: number) => Promise<void>
  isLiked: (fileId: number) => boolean
  likeCount: ComputedRef<number>
}

export function useLikes(galleryId: Ref<number>, fileId?: Ref<number>): UseLikesReturn {
  const likes = ref<LikeWithUser[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)

  const likeCount = computed(() => likes.value.length)

  async function fetchLikes(): Promise<LikeWithUser[]> {
    if (!fileId?.value) return []
    
    loading.value = true
    error.value = null
    
    try {
      const result = await $fetch<LikeWithUser[]>(
        `/api/galleries/${galleryId.value}/images/${fileId.value}/likes`
      )
      likes.value = result
      return result
    } catch (err: any) {
      error.value = err.statusMessage || 'Failed to fetch likes'
      return []
    } finally {
      loading.value = false
    }
  }

  async function toggleLike(targetFileId?: number): Promise<{ liked: boolean; id?: number; fileId?: number; userId?: number; createdAt?: string }> {
    const target = targetFileId || fileId?.value
    if (!target) {
      throw new Error('fileId is required')
    }

    loading.value = true
    error.value = null

    try {
      const result = await $fetch<{ liked: boolean; id: number; fileId: number; userId: number; createdAt: string }>(
        `/api/galleries/${galleryId.value}/images/${target}/likes`,
        { method: 'POST', body: { fileId: target } }
      )

      if (result.liked) {
        likes.value.push({
          id: result.id,
          galleryId: galleryId.value,
          fileId: result.fileId,
          userId: result.userId,
          userName: '',
          displayName: '',
          createdAt: result.createdAt,
        })
      } else {
        likes.value = likes.value.filter(l => l.fileId !== target)
      }

      return result
    } catch (err: any) {
      error.value = err.statusMessage || 'Failed to toggle like'
      throw err
    } finally {
      loading.value = false
    }
  }

  async function removeLike(targetFileId?: number): Promise<void> {
    const target = targetFileId || fileId?.value
    if (!target) {
      throw new Error('fileId is required')
    }

    loading.value = true
    error.value = null

    try {
      await $fetch(`/api/galleries/${galleryId.value}/images/${target}/likes`, {
        method: 'DELETE',
        body: { fileId: target },
      })

      likes.value = likes.value.filter(l => l.fileId !== target)
    } catch (err: any) {
      error.value = err.statusMessage || 'Failed to remove like'
      throw err
    } finally {
      loading.value = false
    }
  }

  function isLiked(targetFileId: number): boolean {
    return likes.value.some(l => l.fileId === targetFileId)
  }

  return {
    likes,
    loading,
    error,
    fetchLikes,
    toggleLike,
    removeLike,
    isLiked,
    likeCount,
  }
}
