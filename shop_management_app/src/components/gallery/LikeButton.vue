<!-- LikeButton.vue - Heart icon button with like count for gallery images -->
<template>
  <button
    class="inline-flex items-center gap-1 rounded-full border bg-background px-2 py-1 text-xs font-medium text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 cursor-pointer"
    :class="liked ? 'border-red-300 dark:border-red-700' : 'border-input'"
    :disabled="loading"
    @click="handleToggleLike"
    :title="liked ? 'Unlike' : 'Like'"
  >
    <Heart
      class="w-4 h-4"
      :class="liked ? 'text-red-500 fill-red-500' : ''"
      :fill="liked ? 'currentColor' : 'none'"
      :stroke-width="liked ? 0 : 2"
    />
    <span v-if="likeCount > 0" class="font-medium">{{ likeCount }}</span>
  </button>
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { Heart } from 'lucide-vue-next'
import { useLikes } from '@/composables/useLikes'

const props = defineProps<{
  galleryId: number
  fileId: number
}>()

const emit = defineEmits<{
  update: []
}>()

const { likes, toggleLike, loading, likeCount, fetchLikes } = useLikes(
  computed(() => props.galleryId),
  computed(() => props.fileId)
)

// Whether this user has liked the current image
const liked = computed(() => likes.value.some((l: any) => l.fileId === props.fileId))

// Hydrate initial like state when the button mounts
onMounted(() => {
  fetchLikes().catch(err => {
    console.error('[LikeButton] Failed to fetch initial likes:', err)
  })
})

async function handleToggleLike() {
  console.log('[LikeButton] handleToggleLike called for fileId:', props.fileId)
  try {
    await toggleLike()
    console.log('[LikeButton] toggleLike succeeded')
    emit('update')
  } catch (err: any) {
    console.error('[LikeButton] Failed to toggle like:', err)
  }
}
</script>
