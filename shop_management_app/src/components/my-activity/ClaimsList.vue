<!-- Claims list for the guest "My Activity" dashboard -->
<template>
  <div class="bg-card border border-border rounded-lg overflow-hidden">
    <!-- Empty -->
    <div v-if="claims.length === 0" class="flex flex-col items-center justify-center p-12 text-center">
      <div class="w-14 h-14 rounded-full bg-muted flex items-center justify-center mb-3">
        <BookmarkCheck class="w-7 h-7 text-muted-foreground" />
      </div>
      <p class="text-foreground font-medium">No claims yet</p>
      <p class="text-sm text-muted-foreground mt-1 max-w-md">
        Artworks you claim from a gallery will appear here with their review status.
      </p>
    </div>

    <!-- Table -->
    <div v-else class="overflow-x-auto">
      <table class="w-full">
        <thead>
          <tr class="bg-muted text-muted-foreground text-xs font-semibold uppercase tracking-wider">
            <th class="px-4 py-3 text-left">Image</th>
            <th class="px-4 py-3 text-left">Gallery</th>
            <th class="px-4 py-3 text-left">Status</th>
            <th class="px-4 py-3 text-left">Requested</th>
            <th class="px-4 py-3 text-left">Updated</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="claim in claims"
            :key="claim.id"
            class="border-b border-border hover:bg-muted/50 transition-colors"
          >
            <!-- Image -->
            <td class="px-4 py-3">
              <div class="flex items-center gap-2">
                <img
                  v-if="claim.previewUrl"
                  :src="claim.previewUrl"
                  :alt="claim.fileName"
                  class="w-10 h-10 rounded object-cover"
                  @error="handleImageError"
                />
                <div v-else class="w-10 h-10 rounded bg-muted flex items-center justify-center">
                  <ImageIcon class="w-5 h-5 text-muted-foreground" />
                </div>
                <span class="text-sm text-muted-foreground truncate max-w-[180px]" :title="claim.fileName">
                  {{ claim.fileName || 'Unknown' }}
                </span>
              </div>
            </td>

            <!-- Gallery -->
            <td class="px-4 py-3">
              <span class="text-sm text-foreground">{{ claim.galleryName || '—' }}</span>
            </td>

            <!-- Status badge -->
            <td class="px-4 py-3">
              <span
                v-if="claim.status === 'pending'"
                class="rounded-full px-2.5 py-0.5 text-xs font-medium bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300 inline-flex items-center"
              >
                <Clock class="w-3 h-3 inline mr-1" />Pending
              </span>
              <span
                v-else-if="claim.status === 'claimed'"
                class="rounded-full px-2.5 py-0.5 text-xs font-medium bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300 inline-flex items-center"
              >
                <Check class="w-3 h-3 inline mr-1" />Claimed
              </span>
              <span
                v-else-if="claim.status === 'declined'"
                class="rounded-full px-2.5 py-0.5 text-xs font-medium bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300 inline-flex items-center"
              >
                <X class="w-3 h-3 inline mr-1" />Declined
              </span>
              <span v-else class="text-xs text-muted-foreground">{{ claim.status }}</span>
            </td>

            <!-- Requested -->
            <td class="px-4 py-3">
              <span class="text-xs text-muted-foreground">{{ formatDate(claim.createdAt) }}</span>
            </td>

            <!-- Updated -->
            <td class="px-4 py-3">
              <span class="text-xs text-muted-foreground">{{ formatDate(claim.updatedAt) }}</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Footer -->
    <div v-if="claims.length > 0" class="border-t border-border px-4 py-3 bg-muted/30">
      <span class="text-xs text-muted-foreground">
        Showing {{ claims.length }} claim{{ claims.length !== 1 ? 's' : '' }}
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { Clock, Check, X, ImageIcon, BookmarkCheck } from 'lucide-vue-next'
import type { MyClaim } from '@/composables/useMyActivity'

interface Props {
  claims: MyClaim[]
}

defineProps<Props>()

function handleImageError(e: Event) {
  const img = e.target as HTMLImageElement
  img.style.display = 'none'
}

function formatDate(dateStr: string | null): string {
  if (!dateStr) {
    return '—'
  }
  return new Date(dateStr).toLocaleDateString()
}
</script>