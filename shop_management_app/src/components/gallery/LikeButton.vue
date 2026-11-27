<!-- LikeButton.vue - Heart icon button with like count for gallery images -->
<template>
  <button
    :class="['like-button', { liked: isLiked }]"
    :disabled="loading"
    @click="handleToggleLike"
    :title="isLiked ? 'Unlike' : 'Like'"
  >
    <span class="like-icon">
      <svg v-if="isLiked" width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
        <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/>
      </svg>
      <svg v-else width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/>
      </svg>
    </span>
    <span class="like-count" v-if="likeCount > 0">{{ likeCount }}</span>
  </button>
</template>

<script setup lang="ts">
import { useLikes } from '@/composables/useLikes'

const props = defineProps<{
  galleryId: number
  fileId: number
}>()

const emit = defineEmits<{
  update: []
}>()

const { isLiked, toggleLike, loading, likeCount } = useLikes(
  computed(() => props.galleryId),
  computed(() => props.fileId)
)

async function handleToggleLike() {
  try {
    await toggleLike()
    emit('update')
  } catch (err: any) {
    console.error('Failed to toggle like:', err)
  }
}
</script>

<style scoped>
.like-button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border: 1px solid var(--border-color, #ddd);
  border-radius: 16px;
  background: white;
  cursor: pointer;
  font-size: 13px;
  color: var(--text-color, #333);
  transition: all 0.2s ease;
}

.like-button:hover {
  background: #f8f8f8;
  border-color: var(--border-color-hover, #ccc);
}

.like-button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.like-button.liked .like-icon {
  color: #e74c3c;
}

.like-icon {
  display: flex;
  align-items: center;
}

.like-count {
  font-weight: 500;
}
</style>
