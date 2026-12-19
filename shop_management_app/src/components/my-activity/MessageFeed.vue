<!-- Message feed for the guest "My Activity" dashboard -->
<template>
  <div class="bg-card border border-border rounded-lg overflow-hidden">
    <!-- Loading -->
    <div v-if="loading" class="flex items-center justify-center p-12">
      <Loader2 class="w-8 h-8 animate-spin text-muted-foreground" />
      <span class="ml-3 text-muted-foreground">Loading messages...</span>
    </div>

    <!-- Empty -->
    <div v-else-if="threads.length === 0" class="flex flex-col items-center justify-center p-12 text-center">
      <div class="w-14 h-14 rounded-full bg-muted flex items-center justify-center mb-3">
        <MessageSquare class="w-7 h-7 text-muted-foreground" />
      </div>
      <p class="text-foreground font-medium">No messages yet</p>
      <p class="text-sm text-muted-foreground mt-1 max-w-md">
        When you start a discussion on an artwork or receive a reply, it will show up here.
      </p>
    </div>

    <!-- List -->
    <div v-else class="divide-y divide-border">
      <button
        v-for="thread in threads"
        :key="thread.annotationId"
        @click="$emit('open', thread)"
        class="w-full flex items-start gap-3 p-4 text-left transition-colors"
        :class="props.muted ? 'opacity-60 hover:opacity-80' : 'hover:bg-muted/50'"
      >
        <!-- Thumbnail -->
        <img
          v-if="thread.previewUrl"
          :src="thread.previewUrl"
          :alt="thread.fileName"
          class="w-12 h-12 rounded object-cover flex-shrink-0"
          @error="handleImageError"
        />
        <div v-else class="w-12 h-12 rounded bg-muted flex items-center justify-center flex-shrink-0">
          <ImageIcon class="w-5 h-5 text-muted-foreground" />
        </div>

        <!-- Content -->
        <div class="flex-1 min-w-0">
          <div class="flex items-center justify-between gap-2">
            <span class="text-sm font-medium text-foreground truncate">
              {{ thread.fileName || 'Artwork' }}
            </span>
            <span class="text-[11px] text-muted-foreground flex-shrink-0">
              {{ formatRelativeTime(thread.lastMessageAt) }}
            </span>
          </div>
          <div class="flex items-center gap-1 mt-0.5">
            <span class="text-xs text-muted-foreground truncate">{{ thread.galleryName }}</span>
          </div>
          <p v-if="thread.latestMessage" class="text-xs text-muted-foreground mt-1 line-clamp-2">
            <span class="font-medium text-foreground">{{ thread.latestMessage.displayName || 'Someone' }}:</span>
            {{ thread.latestMessage.message }}
          </p>
          <div class="flex items-center gap-2 mt-1.5">
            <span class="text-[11px] text-muted-foreground">
              {{ thread.messageCount }} message{{ thread.messageCount !== 1 ? 's' : '' }}
            </span>
            <span
              v-if="thread.threadCount > 1"
              class="inline-flex items-center gap-1 rounded-full bg-muted text-muted-foreground px-2 py-0.5 text-[10px] font-medium"
              :title="`${thread.threadCount} separate threads on this image`"
            >
              {{ thread.threadCount }} threads
            </span>
            <span
              v-if="thread.unreadCount > 0"
              class="inline-flex items-center gap-1 rounded-full bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-300 px-2 py-0.5 text-[10px] font-medium"
            >
              <span class="w-1.5 h-1.5 rounded-full bg-blue-500"></span>
              {{ thread.unreadCount }} new
            </span>
          </div>
        </div>

        <ChevronRight class="w-4 h-4 text-muted-foreground flex-shrink-0 mt-1" />
      </button>
    </div>

    <!-- Footer -->
    <div v-if="threads.length > 0" class="border-t border-border px-4 py-3 bg-muted/30">
      <span class="text-xs text-muted-foreground">
        {{ props.muted ? 'Archived' : 'Showing' }} {{ threads.length }} conversation{{ threads.length !== 1 ? 's' : '' }}
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { Loader2, MessageSquare, ImageIcon, GalleryVerticalEnd, ChevronRight } from 'lucide-vue-next'
import type { MyMessageThread } from '@/composables/useMyActivity'

interface Props {
  threads: MyMessageThread[]
  loading?: boolean
  /** Muted read-only styling for the archived threads view */
  muted?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  loading: false,
  muted: false,
})

defineEmits<{
  open: [thread: MyMessageThread]
}>()

function handleImageError(e: Event) {
  const img = e.target as HTMLImageElement
  img.style.display = 'none'
}

function formatRelativeTime(dateStr: string | null): string {
  if (!dateStr) {
    return ''
  }
  const date = new Date(dateStr)
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const diffMins = Math.floor(diffMs / 60000)
  const diffHours = Math.floor(diffMs / 3600000)
  const diffDays = Math.floor(diffMs / 86400000)

  if (diffMins < 1) {
    return 'just now'
  }
  if (diffMins < 60) {
    return `${diffMins}m ago`
  }
  if (diffHours < 24) {
    return `${diffHours}h ago`
  }
  if (diffDays < 7) {
    return `${diffDays}d ago`
  }
  return date.toLocaleDateString()
}
</script>