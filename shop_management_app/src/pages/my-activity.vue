<!-- My Activity — guest dashboard for messages, claims and likes -->
<template>
  <div class="p-6 max-w-7xl mx-auto">
    <!-- Header -->
    <div class="flex items-center justify-between mb-6">
      <div>
        <h1 class="text-2xl font-semibold text-foreground">My Activity</h1>
        <p class="text-sm text-muted-foreground mt-1">
          Your messages, claim statuses and liked artworks
        </p>
      </div>
      <button
        @click="refreshAll"
        :disabled="loading"
        class="h-9 px-3 bg-card border border-border rounded-md text-sm font-medium text-foreground hover:bg-muted transition-colors disabled:opacity-50 flex items-center gap-2"
      >
        <RefreshCw :class="{ 'animate-spin': loading }" class="w-4 h-4" />
        Refresh
      </button>
    </div>

    <!-- Company notice for guests without an assignment -->
    <div
      v-if="isGuest && userCompanies.length === 0"
      class="flex items-start gap-2 p-3 mb-4 rounded-lg bg-yellow-50 dark:bg-yellow-900/20 border border-yellow-400 dark:border-yellow-700 text-yellow-800 dark:text-yellow-400"
    >
      <AlertCircle class="w-4 h-4 mt-0.5 flex-shrink-0" />
      <div>
        <span class="text-sm font-medium">No company assigned</span>
        <p class="text-xs mt-1 opacity-80">
          You need to be assigned to a company to join discussions. Please contact the administrator.
        </p>
      </div>
    </div>

    <!-- Stats -->
    <GuestStatsCards
      :unread-messages="activity.summary.value.unreadMessages"
      :total-likes="activity.summary.value.totalLikes"
      :pending-claims="activity.summary.value.pendingClaims"
      :claimed-claims="activity.summary.value.claimedClaims"
      :declined-claims="activity.summary.value.declinedClaims"
    />

    <!-- Tabs -->
    <div class="flex items-center gap-1 mb-4 border-b border-border">
      <button
        v-for="tab in tabs"
        :key="tab.id"
        @click="activeTab = tab.id"
        class="px-3 py-2 text-sm font-medium border-b-2 -mb-px transition-colors flex items-center gap-2"
        :class="activeTab === tab.id
          ? 'border-blue-500 text-blue-600 dark:text-blue-400'
          : 'border-transparent text-muted-foreground hover:text-foreground'"
      >
        <component :is="tab.icon" class="w-4 h-4" />
        {{ tab.label }}
        <span
          v-if="tab.id === 'messages' && activity.summary.value.unreadMessages > 0"
          class="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-blue-500 text-white text-[10px] font-semibold"
        >
          {{ activity.summary.value.unreadMessages }}
        </span>
        <span
          v-else-if="tab.count !== undefined && tab.count > 0"
          class="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-muted text-muted-foreground text-[10px] font-semibold"
        >
          {{ tab.count }}
        </span>
      </button>
    </div>

    <!-- Filters (gallery + unread toggle) -->
    <div class="flex flex-wrap items-end gap-4 mb-4">
      <div>
        <label class="block text-xs font-medium text-muted-foreground mb-1">Gallery</label>
        <select
          :value="activity.filters.value.galleryId ?? ''"
          @change="handleGalleryFilterChange"
          class="h-10 px-3 bg-background border border-input rounded-md text-sm focus-visible:ring-2 focus-visible:ring-ring"
        >
          <option value="">All galleries</option>
          <option v-for="gal in galleries" :key="gal.id" :value="gal.id">{{ gal.name }}</option>
        </select>
      </div>

      <div v-if="activeTab === 'messages'" class="flex items-end gap-3">
        <label class="flex items-center gap-2 h-10 px-3 bg-background border border-input rounded-md text-sm cursor-pointer">
          <input
            type="checkbox"
            :checked="activity.filters.value.unreadOnly"
            @change="handleUnreadOnlyChange"
            class="rounded"
          />
          Unread only
        </label>
      </div>

      <div v-if="activeTab === 'claims'">
        <label class="block text-xs font-medium text-muted-foreground mb-1">Claim status</label>
        <select
          :value="activity.filters.value.claimStatus"
          @change="handleClaimStatusChange"
          class="h-10 px-3 bg-background border border-input rounded-md text-sm focus-visible:ring-2 focus-visible:ring-ring"
        >
          <option value="all">All</option>
          <option value="pending">Pending</option>
          <option value="claimed">Claimed</option>
          <option value="declined">Declined</option>
        </select>
      </div>
    </div>

    <!-- Tab content -->
    <MessageFeed
      v-show="activeTab === 'messages'"
      :threads="messages"
      :loading="loading"
      @open="openThread"
    />
    <!-- Archived threads (read-only, muted styling) -->
    <MessageFeed
      v-show="activeTab === 'archived'"
      :threads="archivedMessages"
      :loading="loading"
      :muted="true"
      @open="openThread"
    />
    <ClaimsList v-show="activeTab === 'claims'" :claims="claims" />
    <LikesGrid v-show="activeTab === 'likes'" :likes="likes" />

    <!-- Thread panel — reuses the shared AnnotationPanel (single codebase).
         Rendered WITHOUT a wrapper: the panel's own fixed right-side drawer
         (backdrop + anchored panel) provides the modal chrome. A centered
         wrapper previously collapsed around the panel's fixed overlay (the
         "rogue line" artifact) and centered the drawer instead of right-anchoring it.
         Archived-tab conversations load with threadFilter='all' so the resolved
         thread (and any sibling threads) are visible in the panel. -->
    <AnnotationPanel
      v-if="showThreadModal && selectedThread"
      :annotation-id="selectedThread.annotationId"
      :file-name="selectedThread.fileName"
      :is-open="true"
      :thread-filter="activeTab === 'archived' ? 'all' : 'active'"
      @close="closeThread"
    />

    <!-- Error toast -->
    <div
      v-if="activity.error.value"
      class="fixed bottom-4 right-4 bg-destructive text-destructive-foreground px-4 py-3 rounded-lg shadow-lg max-w-md"
    >
      <p class="text-sm">{{ activity.error.value }}</p>
      <button @click="activity.error.value = null" class="text-xs mt-2 underline">Dismiss</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import { RefreshCw, MessageSquare, BadgeCheck, Heart, Archive, AlertCircle } from 'lucide-vue-next'
import { useAuth } from '@/composables/useAuth'
import { useMyActivity, type MyMessageThread } from '@/composables/useMyActivity'
import { useDashboardEvents } from '@/composables/useDashboardEvents'
import AnnotationPanel from '@/components/gallery/AnnotationPanel.vue'
import GuestStatsCards from '@/components/my-activity/GuestStatsCards.vue'
import MessageFeed from '@/components/my-activity/MessageFeed.vue'
import ClaimsList from '@/components/my-activity/ClaimsList.vue'
import LikesGrid from '@/components/my-activity/LikesGrid.vue'

definePageMeta({
  layout: 'default',
})

useHead({
  title: 'My Activity - Art Management',
})

const { user, isGuest } = useAuth()
const activity = useMyActivity()
const loading = computed(() => activity.loading.value)

// Local computed refs so templates receive unwrapped values
const messages = computed(() => activity.messages.value)
const claims = computed(() => activity.claims.value)
const likes = computed(() => activity.likes.value)

// Archived (resolved) threads — fetched separately when the tab is opened
const archivedMessages = ref<MyMessageThread[]>([])
const archivedLoading = ref(false)
async function fetchArchived() {
  archivedLoading.value = true
  try {
    const params: Record<string, string | number> = { resolved: 'true' }
    if (activity.filters.value.galleryId) params.galleryId = activity.filters.value.galleryId
    archivedMessages.value = await $fetch<MyMessageThread[]>('/api/my-activity/messages', { params })
  } catch (e) {
    console.error('[my-activity] Failed to fetch archived messages:', e)
  } finally {
    archivedLoading.value = false
  }
}

const activeTab = ref<'messages' | 'claims' | 'likes' | 'archived'>('messages')

const tabs = computed(() => [
  {
    id: 'messages' as const,
    label: 'Messages',
    icon: MessageSquare,
  },
  {
    id: 'claims' as const,
    label: 'My claims',
    icon: BadgeCheck,
    count: activity.claims.value.length,
  },
  {
    id: 'likes' as const,
    label: 'My likes',
    icon: Heart,
    count: activity.likes.value.length,
  },
  {
    id: 'archived' as const,
    label: 'Archived',
    icon: Archive,
  },
])

// Galleries the guest can access (for the filter dropdown)
const galleries = ref<Array<{ id: number; name: string }>>([])
async function fetchGalleries() {
  try {
    const result = await $fetch<Array<{ id: number; name: string }>>('/api/galleries/my')
    galleries.value = result || []
  } catch (e) {
    console.error('[my-activity] Failed to fetch galleries:', e)
  }
}

// Company assignments (informational notice for guests)
const userCompanies = ref<Array<{ id: number; name: string }>>([])
async function fetchCompanies() {
  if (!isGuest.value) return
  try {
    const assignments = await $fetch<any[]>('/api/users/me/company')
    userCompanies.value = (assignments || []).map((a: any) => ({ id: a.companyId, name: a.companyName }))
  } catch (e) {
    console.error('[my-activity] Failed to fetch companies:', e)
  }
}

// Live updates via the guest SSE channel:
//  - annotation_unread_delta / thread_read → authoritative unread counters (SET)
//  - new_message → update the chat list row (preview, count, badge, ordering)
//    without a full refetch, so the list doesn't jump under the user.
//  - message_deleted → refresh the chat-list row/preview when needed
const { connect: connectEvents, disconnect: disconnectEvents } = useDashboardEvents(
  (event: any) => {
    if (event.type === 'new_message') {
      activity.applyNewMessage(event, (user.value as any)?.id)
      return
    }
    if (event.type === 'message_deleted') {
      activity.applyMessageDeleted(event)
      return
    }
    if (event.type === 'thread_resolved') {
      // Remove the resolved thread from the active chat list
      activity.applyThreadResolved(event.annotationId)
      return
    }
    activity.applyUnreadCount(event.annotationId, event.unreadCount)
  },
  '/api/my-activity/events'
)

async function refreshAll() {
  await activity.fetchAll()
}

// --- Filter handlers ---
async function handleGalleryFilterChange(e: Event) {
  const value = (e.target as HTMLSelectElement).value
  activity.filters.value.galleryId = value ? parseInt(value, 10) : null
  await refreshAll()
}

async function handleUnreadOnlyChange(e: Event) {
  activity.filters.value.unreadOnly = (e.target as HTMLInputElement).checked
  await activity.fetchMessages()
}

// Fetch archived threads when the Archived tab is selected
watch(activeTab, (tab) => {
  if (tab === 'archived') {
    void fetchArchived()
  }
})

async function handleClaimStatusChange(e: Event) {
  activity.filters.value.claimStatus = (e.target as HTMLSelectElement).value as any
  await activity.fetchClaims()
}

// --- Thread modal ---
const showThreadModal = ref(false)
const selectedThread = ref<MyMessageThread | null>(null)

function openThread(thread: MyMessageThread) {
  selectedThread.value = thread
  showThreadModal.value = true
}

async function closeThread() {
  showThreadModal.value = false
  selectedThread.value = null
  // Refresh so badges/counts reflect the thread that was just read
  await refreshAll()
}

onMounted(async () => {
  connectEvents()
  await Promise.all([fetchGalleries(), fetchCompanies(), refreshAll()])
})

onUnmounted(() => {
  disconnectEvents()
})
</script>