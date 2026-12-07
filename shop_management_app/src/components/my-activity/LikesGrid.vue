<!-- Likes grid for the guest "My Activity" dashboard -->
<template>
  <div class="bg-card border border-border rounded-lg overflow-hidden">
    <!-- Empty -->
    <div v-if="likes.length === 0" class="flex flex-col items-center justify-center p-12 text-center">
      <div class="w-14 h-14 rounded-full bg-muted flex items-center justify-center mb-3">
        <Heart class="w-7 h-7 text-muted-foreground" />
      </div>
      <p class="text-foreground font-medium">No likes yet</p>
      <p class="text-sm text-muted-foreground mt-1 max-w-md">
        Artworks you like in a gallery will be listed here.
      </p>
    </div>

    <!-- Grid -->
    <div v-else class="p-4">
      <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
        <div
          v-for="like in likes"
          :key="like.id"
          class="group rounded-lg border border-border overflow-hidden bg-background"
        >
          <div class="aspect-square bg-muted relative overflow-hidden">
            <img
              v-if="like.previewUrl"
              :src="like.previewUrl"
              :alt="like.fileName"
              class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
              loading="lazy"
              @error="handleImageError"
            />
            <div v-else class="w-full h-full flex items-center justify-center">
              <ImageIcon class="w-8 h-8 text-muted-foreground" />
            </div>
            <div class="absolute top-2 right-2 w-6 h-6 rounded-full bg-pink-500 flex items-center justify-center">
              <Heart class="w-3.5 h-3.5 text-white fill-current" />
            </div>
          </div>
          <div class="p-2.5">
            <p class="text-xs font-medium text-foreground truncate" :title="like.fileName">
              {{ like.fileName || 'Unknown' }}
            </p>
            <div class="flex items-center gap-1 mt-1">
              <GalleryVerticalEnd class="w-3 h-3 text-muted-foreground flex-shrink-0" />
              <span class="text-[11px] text-muted-foreground truncate">{{ like.galleryName || '—' }}</span>
            </div>
            <p class="text-[11px] text-muted-foreground mt-0.5">{{ formatDate(like.createdAt) }}</p>
          </div>
        </div>
      </div>
    </div>

    <!-- Footer -->
    <div v-if="likes.length > 0" class="border-t border-border px-4 py-3 bg-muted/30">
      <span class="text-xs text-muted-foreground">
        {{ likes.length }} liked artwork{{ likes.length !== 1 ? 's' : '' }}
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { Heart, ImageIcon, GalleryVerticalEnd } from 'lucide-vue-next'
import type { MyLike } from '@/composables/useMyActivity'

interface Props {
  likes: MyLike[]
}

defineProps<Props>()

function handleImageError(e: Event) {
  const img = e.target as HTMLImageElement
  img.style.display = 'none'
}

function formatDate(dateStr: string | null): string {
  if (!dateStr) {
    return ''
  }
  return new Date(dateStr).toLocaleDateString()
}
</script>