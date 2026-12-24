<!-- Annotations & Interest Dashboard Page -->
<template>
  <div class="p-6 max-w-7xl mx-auto">
    <!-- Header -->
    <div class="flex items-center justify-between mb-6">
      <div>
        <h1 class="text-2xl font-semibold text-foreground">Annotations & Interest</h1>
        <p class="text-sm text-muted-foreground mt-1">Track and respond to guest activity across your galleries</p>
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


    <!-- Active / Archive toggle -->
    <div class="flex items-center gap-1 mb-4 border-b border-border">
      <button
        @click="toggleView(false)"
        class="px-3 py-2 text-sm font-medium border-b-2 -mb-px transition-colors"
        :class="!interest.filters.value.showResolved
          ? 'border-blue-500 text-blue-600 dark:text-blue-400'
          : 'border-transparent text-muted-foreground hover:text-foreground'"
      >
        Active
      </button>
      <button
        @click="toggleView(true)"
        class="px-3 py-2 text-sm font-medium border-b-2 -mb-px transition-colors"
        :class="interest.filters.value.showResolved
          ? 'border-blue-500 text-blue-600 dark:text-blue-400'
          : 'border-transparent text-muted-foreground hover:text-foreground'"
      >
        Archived Annotations
      </button>
    </div>

    <!-- Filter Bar -->
    <FilterBar
      :filters="filters"
      :galleries="galleries"
      :guests="guests"
      :loading="loading"
      @update:filters="interest.filters.value = $event"
      @reset="handleReset"
      @mark-read="interest.markAllRead()"
    />

    <!-- Stats Cards -->
    <StatsCards
      :total-likes="stats.totalLikes"
      :pending-claims="stats.pendingClaims"
      :claimed-claims="stats.claimedClaims"
      :declined-claims="stats.declinedClaims"
      :unanswered-annotations="stats.unansweredAnnotations"
    />


    <!-- Activity Table -->
    <ActivityTable
      :activity="activity"
      :loading="loading"
      @reply="openReplyModal"
      @update-status="handleStatusUpdate"
    />

    <!-- Reply panel (reuses the shared AnnotationPanel for a single codebase).
         Rendered WITHOUT a wrapper: the panel's own fixed right-side drawer
         (backdrop + anchored panel) provides the modal chrome. A centered
         wrapper previously collapsed around the panel's fixed overlay (the
         "rogue line" artifact) and centered the drawer instead of right-anchoring it.
         Archive view rows open with threadFilter='all' so the resolved thread
         (and any sibling threads) are visible in the panel. -->
    <AnnotationPanel
      v-if="showReplyModal && selectedAnnotation"
      :annotation-id="selectedAnnotation.id"
      :file-name="selectedAnnotation.fileName"
      :is-open="true"
      :thread-filter="interest.filters.value.showResolved ? 'all' : 'active'"
      @close="showReplyModal = false"
    />

  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import { RefreshCw } from 'lucide-vue-next'
import { useAnnotationsInterest } from '@/composables/useAnnotationsInterest'
import type { ActivityItem } from '@/lib/annotations-schema'
import { useRoute, useRouter } from 'vue-router'
import StatsCards from '@/components/annotations-interest/StatsCards.vue'
import FilterBar from '@/components/annotations-interest/FilterBar.vue'
import ActivityTable from '@/components/annotations-interest/ActivityTable.vue'
import AnnotationPanel from '@/components/gallery/AnnotationPanel.vue'
import { useDashboardEvents } from '@/composables/useDashboardEvents'

// Operators (admin OR user), not admin-only. Every endpoint behind this page
// already rejects guests and serves admin/user — `guests.get.ts`,
// `activity.get.ts`, `reply.post.ts`, `mark-read.post.ts` and `events.get.ts`
// all check `role === 'guest'` — so the route was the ONLY thing keeping a
// `user` out, and it was keeping them out of a page they were meant to use.
definePageMeta({ middleware: 'operator' })

const route = useRoute()
const router = useRouter()

const interest = useAnnotationsInterest()
const loading = computed(() => interest.loading.value)

// Dashboard SSE: update ONLY the unread counter of the affected row on new
// messages — no full list refetch, so the list doesn't jump around under load.
const { connect: connectDashboard, disconnect: disconnectDashboard } = useDashboardEvents((event) => {
  // message_deleted: the delete endpoint already pushes an authoritative
  // annotation_unread_delta right after, so the counter correction below
  // handles it — nothing else to do here.
  if (event.type === 'message_deleted') return

  // The server sends the AUTHORITATIVE unread count for this viewer (computed
  // from bre_annotation_reads). We SET the counter to this value — no increment/
  // decrement heuristics, so multiple admins/users each see their correct count.
  const list = interest.activity.value
  const row = list.find(
    (a: any) =>
      a.galleryId === event.galleryId &&
      Number(a.fileId) === Number(event.fileId) &&
      a.userId === event.threadUserId
  )
  if (row) {
    row.unansweredCount = event.unreadCount
  }
})

onMounted(() => {
  connectDashboard()
})

onUnmounted(() => {
  disconnectDashboard()
})

// Create local computed refs so Vue templates receive the unwrapped values
const activity = computed(() => interest.activity.value)
const guests = computed(() => interest.guests.value)
const filters = computed(() => interest.filters.value)

// Auto-fetch activity & guests when filters change (deep watch)
watch(
  () => interest.filters.value,
  () => {
    interest.fetchActivity()
    interest.fetchGuests()
  },
  { deep: true }
)

// Fetch user's galleries and companies
const galleries = ref<Array<{ id: number; name: string }>>([])
const companies = ref<Array<{ id: number; name: string }>>([])

// Load data function
async function loadData() {
  try {
    const [galleriesResult, companiesResult] = await Promise.all([
      $fetch('/api/galleries'),
      $fetch('/api/companies'),
    ])
    galleries.value = galleriesResult || []
    companies.value = (companiesResult as any).companies || []
  } catch (e) {
    console.error('Failed to fetch galleries/companies:', e)
  }
  await Promise.all([
    interest.fetchActivity(),
    interest.fetchGuests(),
  ])
}

onMounted(() => {
  loadData()
})

// Watch for route changes (handles navigation back to this page)
watch(
  () => route.fullPath,
  () => {
    loadData()
  }
)

// Stats — updated for aggregated types[] and claimStatuses[] arrays
const stats = computed(() => {
  const act = interest.activity.value
  return {
    totalLikes: act.filter(a => a.types.includes('like')).length,
    pendingClaims: act.filter(a => a.types.includes('claim') && a.claimStatuses.includes('pending')).length,
    claimedClaims: act.filter(a => a.types.includes('claim') && a.claimStatuses.includes('claimed')).length,
    declinedClaims: act.filter(a => a.types.includes('claim') && a.claimStatuses.includes('declined')).length,
    unansweredAnnotations: act.reduce((sum: number, a: any) => sum + (a.unansweredCount || 0), 0),
  }
})

// Reply modal
const showReplyModal = ref(false)
const selectedAnnotation = ref<ActivityItem | null>(null)

function openReplyModal(activity: ActivityItem) {
  selectedAnnotation.value = activity
  showReplyModal.value = true
}

function toggleView(showResolved: boolean) {
  interest.filters.value.showResolved = showResolved
  interest.fetchActivity()
}

async function handleReset() {
  interest.resetFilters()
  await interest.fetchActivity()
  await interest.fetchGuests()
}

async function handleStatusUpdate(activity: ActivityItem, newStatus: string) {
  // Only claim rows can have their status updated
  if (!activity.types.includes('claim')) return

  // Resolve the underlying claim id(s) for this guest+image and update each
  // via the claim status endpoint (grants/declines license rights)
  const claimIds = activity.claimIds || []
  if (claimIds.length === 0) {
    console.error('[annotations-interest] No claim id available for status update', activity)
    return
  }

  try {
    for (const claimId of claimIds) {
      await $fetch(`/api/claims/${claimId}/status`, {
        method: 'PUT',
        body: { status: newStatus },
      })
    }
    await interest.fetchActivity()
  } catch (e: any) {
    console.error('[annotations-interest] Failed to update claim status:', e)
  }
}

async function refreshAll() {
  await loadData()
}
</script>
