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

    <!-- Reply Modal -->
    <AnnotationReplyModal
      :open="showReplyModal"
      :annotation="selectedAnnotation"
      @close="showReplyModal = false"
      @send="handleReply"
    />

    <!-- Error toast -->
    <div
      v-if="interest.error"
      class="fixed bottom-4 right-4 bg-destructive text-destructive-foreground px-4 py-3 rounded-lg shadow-lg max-w-md"
    >
      <p class="text-sm">{{ interest.error }}</p>
      <button @click="interest.error = null" class="text-xs mt-2 underline">Dismiss</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue'
import { RefreshCw } from 'lucide-vue-next'
import { useAnnotationsInterest } from '@/composables/useAnnotationsInterest'
import type { ActivityItem } from '@/lib/annotations-schema'
import { useRoute, useRouter } from 'vue-router'
import StatsCards from '@/components/annotations-interest/StatsCards.vue'
import FilterBar from '@/components/annotations-interest/FilterBar.vue'
import ActivityTable from '@/components/annotations-interest/ActivityTable.vue'
import AnnotationReplyModal from '@/components/annotations-interest/AnnotationReplyModal.vue'

definePageMeta({ middleware: 'admin' })

const route = useRoute()
const router = useRouter()

const interest = useAnnotationsInterest()
const loading = computed(() => interest.loading.value)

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

async function handleReply(message: string, _annotationId: number, onDone: () => void) {
  if (selectedAnnotation.value) {
    await interest.replyToAnnotation(selectedAnnotation.value.id, message)
    await interest.fetchActivity()
  }
  onDone()
}

async function handleReset() {
  interest.resetFilters()
  await interest.fetchActivity()
  await interest.fetchGuests()
}

async function handleStatusUpdate(activity: ActivityItem, newStatus: string) {
  // Check if the activity has claim types
  if (activity.types.includes('claim')) {
    await interest.fetchActivity()
  }
}

async function refreshAll() {
  await loadData()
}
</script>
