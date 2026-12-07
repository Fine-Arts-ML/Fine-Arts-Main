<!-- Activity Table for Annotations & Interest Dashboard -->
<template>
  <div class="bg-card border border-border rounded-lg overflow-hidden">
    <!-- Loading state -->
    <div v-if="loading" class="flex items-center justify-center p-12">
      <Loader2 class="w-8 h-8 animate-spin text-muted-foreground" />
      <span class="ml-3 text-muted-foreground">Loading activity...</span>
    </div>

    <!-- Empty state -->
    <div v-else-if="activity.length === 0" class="flex items-center justify-center p-12">
      <MessageSquare class="w-8 h-8 text-muted-foreground" />
      <span class="ml-3 text-muted-foreground">No activity found</span>
    </div>

    <!-- Table -->
    <div v-else class="overflow-x-auto">
      <table class="w-full">
        <thead>
          <tr class="bg-muted text-muted-foreground text-xs font-semibold uppercase tracking-wider">
            <th class="px-4 py-3 text-left">Gallery</th>
            <th class="px-4 py-3 text-left">Image</th>
            <th class="px-4 py-3 text-left">Guest</th>
            <th class="px-4 py-3 text-left">Company</th>
            <th class="px-4 py-3 text-left">Type</th>
            <th class="px-4 py-3 text-left">Status</th>
            <th class="px-4 py-3 text-center">Messages</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="item in activity"
            :key="item.fileId + '-' + item.userId"
            class="border-b border-border hover:bg-muted/50 transition-colors"
          >
            <!-- Gallery -->
            <td class="px-4 py-3">
              <span class="text-sm text-foreground">{{ item.galleryName }}</span>
            </td>

            <!-- Image thumbnail + filename -->
            <td class="px-4 py-3">
              <div class="flex items-center gap-2">
                <img
                  v-if="item.previewUrl"
                  :src="item.previewUrl"
                  :alt="item.fileName"
                  class="w-10 h-10 rounded object-cover"
                  @error="handleImageError"
                />
                <div
                  v-else
                  class="w-10 h-10 rounded bg-muted flex items-center justify-center"
                >
                  <ImageIcon class="w-5 h-5 text-muted-foreground" />
                </div>
                <span class="text-sm text-muted-foreground truncate max-w-[150px]" :title="item.fileName">
                  {{ item.fileName || 'Unknown' }}
                </span>
              </div>
            </td>

            <!-- Guest -->
            <td class="px-4 py-3">
              <div class="flex items-center gap-2">
                <div class="w-6 h-6 rounded-full bg-primary/10 flex items-center justify-center">
                  <span class="text-xs font-medium text-primary">{{ getInitial(item.displayName) }}</span>
                </div>
                <span class="text-sm text-foreground">{{ item.displayName }}</span>
              </div>
            </td>

            <!-- Company -->
            <td class="px-4 py-3">
              <div v-if="item.companyName" class="flex items-center gap-1">
                <span class="text-xs text-foreground">{{ item.companyName }}</span>
              </div>
              <span v-else class="text-xs text-muted-foreground italic">Unclassified</span>
            </td>

            <!-- Type badges — aggregated -->
            <td class="px-4 py-3">
              <div class="flex flex-wrap gap-1">
                <!-- Like badge -->
                <span
                  v-if="item.types.includes('like')"
                  class="rounded-full px-2.5 py-0.5 text-xs font-medium bg-pink-100 text-pink-800 dark:bg-pink-900/30 dark:text-pink-300 inline-flex items-center"
                >
                  <Heart class="w-3 h-3 inline mr-1" />Like
                </span>

                <!-- Annotation badge -->
                <span
                  v-if="item.types.includes('annotation')"
                  class="rounded-full px-2.5 py-0.5 text-xs font-medium bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300 inline-flex items-center"
                >
                  <MessageSquare class="w-3 h-3 inline mr-1" />Annotation
                </span>

                <!-- Fallback if no recognized types at all -->
                <span
                  v-if="!item.types || item.types.length === 0"
                  class="rounded-full px-2.5 py-0.5 text-xs font-medium bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-300"
                >
                  Unknown
                </span>
              </div>
            </td>

            <!-- Claim status control — shown whenever the guest has a claim,
                 regardless of other activity types (likes/annotations on the same image).
                 The control carries the status coloring (previously on the TYPE column bubbles). -->
            <td class="px-4 py-3">
              <div v-if="item.types.includes('claim') && item.claimStatuses.length > 0">
                <select
                  :value="item.claimStatuses[0]"
                  @change="handleStatusChange(item, $event)"
                  title="Set claim status (grant or decline license rights)"
                  class="text-xs font-medium rounded-full px-2.5 py-0.5 border cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  :class="statusSelectClasses[item.claimStatuses[0]] || 'border-border bg-background text-foreground'"
                >
                  <option value="pending">Pending</option>
                  <option value="claimed">Claimed</option>
                  <option value="declined">Declined</option>
                </select>
              </div>
              <span v-else class="text-xs text-muted-foreground">—</span>
            </td>

            <!-- Messages (count + reply button fused) -->
            <td class="px-4 py-3 text-center">
              <button
                v-if="item.annotationsCount && item.annotationsCount > 0"
                @click="$emit('reply', item)"
                class="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-border bg-card text-foreground hover:bg-muted hover:border-primary/50 transition-colors group relative"
                title="Open thread & reply"
              >
                <MessageSquare class="w-3.5 h-3.5" />
                <span class="text-sm font-medium">{{ item.annotationsCount }}</span>
                <span
                  v-if="item.unansweredCount && item.unansweredCount > 0"
                  class="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-red-500 text-white text-[10px] flex items-center justify-center font-bold ring-2 ring-card"
                >
                  {{ item.unansweredCount }}
                </span>
              </button>
              <span v-else class="text-xs text-muted-foreground">—</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Footer -->
    <div v-if="activity.length > 0" class="border-t border-border px-4 py-3 bg-muted/30">
      <span class="text-xs text-muted-foreground">
        Showing {{ activity.length }} activity items
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  Heart, MessageSquare, ImageIcon, Loader2, Building2,
} from 'lucide-vue-next'
import type { ActivityItem } from '@/lib/annotations-schema'

interface Props {
  activity: ActivityItem[]
  loading?: boolean
}

withDefaults(defineProps<Props>(), {
  loading: false,
})

const emit = defineEmits<{
  reply: [activity: ActivityItem]
  updateStatus: [activity: ActivityItem, newStatus: string]
}>()

// Status color mapping for the STATUS column select (transferred from the
// former TYPE column claim bubbles) — follows DESIGN_PLAN §5.5 badge colors
const statusSelectClasses: Record<string, string> = {
  pending: 'bg-yellow-100 text-yellow-800 border-yellow-500 dark:bg-yellow-900/30 dark:text-yellow-300',
  claimed: 'bg-green-100 text-green-800 border-green-500 dark:bg-green-900/30 dark:text-green-300',
  declined: 'bg-red-100 text-red-800 border-red-500 dark:bg-red-900/30 dark:text-red-300',
}

function getInitial(name: string): string {
  return (name || '?').charAt(0).toUpperCase()
}

function handleImageError(event: Event) {
  (event.target as HTMLImageElement).style.display = 'none'
}

function handleStatusChange(item: ActivityItem, event: Event) {
  const newStatus = (event.target as HTMLSelectElement).value
  emit('updateStatus', item, newStatus)
}
</script>
