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
            <th
              v-for="col in columns"
              :key="col.key"
              class="px-4 py-3 text-left"
              :class="col.key === 'messages' ? 'text-center' : ''"
            >
              <button
                @click="toggleSort(col.key)"
                class="inline-flex items-center gap-1 uppercase tracking-wider hover:text-foreground transition-colors cursor-pointer select-none"
                :title="`Sort by ${col.label}`"
              >
                {{ col.label }}
                <ArrowUpDown v-if="sortKey !== col.key" class="w-3 h-3 opacity-40" />
                <ArrowUp v-else-if="sortDir === 'asc'" class="w-3 h-3" />
                <ArrowDown v-else class="w-3 h-3" />
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="item in sortedActivity"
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
                  :class="statusSelectClasses[item.claimStatuses[0]!] || 'border-border bg-background text-foreground'"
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
import { ref, computed } from 'vue'
import {
  Heart, MessageSquare, ImageIcon, Loader2, Building2, ArrowUpDown, ArrowUp, ArrowDown,
} from 'lucide-vue-next'
import type { ActivityItem } from '@/lib/annotations-schema'

interface Props {
  activity: ActivityItem[]
  loading?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  loading: false,
})

const emit = defineEmits<{
  reply: [activity: ActivityItem]
  updateStatus: [activity: ActivityItem, newStatus: string]
}>()

// --- Client-side column sorting ---
type SortKey = 'gallery' | 'image' | 'guest' | 'company' | 'type' | 'status' | 'messages'
type SortDir = 'asc' | 'desc'

const columns: { key: SortKey; label: string }[] = [
  { key: 'gallery', label: 'Gallery' },
  { key: 'image', label: 'Image' },
  { key: 'guest', label: 'Guest' },
  { key: 'company', label: 'Company' },
  { key: 'type', label: 'Type' },
  { key: 'status', label: 'Status' },
  { key: 'messages', label: 'Messages' },
]

// Default sort: latest annotation activity first (rows without messages
// fall back to their latest activity timestamp, then to the bottom for 'desc')
const sortKey = ref<SortKey>('messages')
const sortDir = ref<SortDir>('desc')

function toggleSort(key: SortKey) {
  if (sortKey.value === key) {
    sortDir.value = sortDir.value === 'asc' ? 'desc' : 'asc'
  } else {
    sortKey.value = key
    // Text columns default to A→Z; numeric/date columns default to newest/largest first
    sortDir.value = key === 'gallery' || key === 'image' || key === 'guest' || key === 'company' ? 'asc' : 'desc'
  }
}

/** Extract the comparable value for a row under the active sort key. */
function sortValue(item: ActivityItem, key: SortKey): string | number {
  switch (key) {
    case 'gallery':
      return (item.galleryName || '').toLowerCase()
    case 'image':
      return (item.fileName || '').toLowerCase()
    case 'guest':
      return (item.displayName || '').toLowerCase()
    case 'company':
      return (item.companyName || '').toLowerCase()
    case 'type':
      // Sort by the first activity type (stable ordering: annotation > claim > like)
      return item.types.includes('annotation') ? 2 : item.types.includes('claim') ? 1 : 0
    case 'status':
      // Pending > claimed > declined ordering, then 'none'
      if (item.claimStatuses.includes('pending')) return 2
      if (item.claimStatuses.includes('claimed')) return 1
      if (item.claimStatuses.includes('declined')) return 0
      return -1
    case 'messages':
    default: {
      // Latest annotation MESSAGE time when available, else the row's latest
      // activity time (likes/claims/annotation creation)
      const msgTime = item.lastAnnotationAt ? new Date(item.lastAnnotationAt).getTime() : 0
      const activityTime = item.latestCreatedAt ? new Date(item.latestCreatedAt).getTime() : 0
      return Math.max(msgTime, activityTime)
    }
  }
}

const sortedActivity = computed(() => {
  const rows = [...props.activity]
  const dir = sortDir.value === 'asc' ? 1 : -1
  rows.sort((a, b) => {
    const va = sortValue(a, sortKey.value)
    const vb = sortValue(b, sortKey.value)
    if (typeof va === 'string' && typeof vb === 'string') {
      return va.localeCompare(vb) * dir
    }
    return ((va as number) - (vb as number)) * dir
  })
  return rows
})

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
