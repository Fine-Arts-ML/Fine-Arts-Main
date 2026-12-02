<!-- Filter Bar for Annotations & Interest Dashboard -->
<template>
  <div class="bg-muted/50 border border-border rounded-lg p-4 mb-6">
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
      <!-- Gallery Filter -->
      <div>
        <label class="block text-xs font-medium text-muted-foreground mb-1">Gallery</label>
        <select
          :value="filters.galleryId ?? ''"
          @change="$emit('update:filters', { ...filters, galleryId: $event.target.value ? parseInt($event.target.value, 10) : null })"
          class="w-full h-10 px-3 bg-background border border-input rounded-md text-sm focus-visible:ring-2 focus-visible:ring-ring"
        >
          <option value="">All Galleries</option>
          <option
            v-for="gal in galleries"
            :key="gal.id"
            :value="gal.id"
          >{{ gal.name }}</option>
        </select>
      </div>

      <!-- Guest Filter -->
      <div>
        <label class="block text-xs font-medium text-muted-foreground mb-1">Guest</label>
        <select
          :value="filters.guestId ?? ''"
          @change="$emit('update:filters', { ...filters, guestId: $event.target.value ? parseInt($event.target.value, 10) : null })"
          class="w-full h-10 px-3 bg-background border border-input rounded-md text-sm focus-visible:ring-2 focus-visible:ring-ring"
          :disabled="guestsLoading"
        >
          <option value="">All Guests</option>
          <option
            v-for="guest in guests"
            :key="guest.userId"
            :value="guest.userId"
          >{{ guest.displayName }} ({{ guest.activityCount }})</option>
        </select>
      </div>

      <!-- Company Filter -->
      <div>
        <label class="block text-xs font-medium text-muted-foreground mb-1">Company</label>
        <select
          :value="filters.companyId ?? ''"
          @change="$emit('update:filters', { ...filters, companyId: $event.target.value ? parseInt($event.target.value, 10) : null })"
          class="w-full h-10 px-3 bg-background border border-input rounded-md text-sm focus-visible:ring-2 focus-visible:ring-ring"
        >
          <option value="">All Companies</option>
          <option
            v-for="company in companies"
            :key="company.id"
            :value="company.id"
          >{{ company.name }}</option>
        </select>
      </div>

      <!-- Type Filter -->
      <div>
        <label class="block text-xs font-medium text-muted-foreground mb-1">Type</label>
        <select
          :value="filters.type"
          @change="$emit('update:filters', { ...filters, type: $event.target.value as typeof filters.type })"
          class="w-full h-10 px-3 bg-background border border-input rounded-md text-sm focus-visible:ring-2 focus-visible:ring-ring"
        >
          <option value="all">All</option>
          <option value="like">Likes</option>
          <option value="claim">Claims</option>
          <option value="annotation">Annotations</option>
        </select>
      </div>

      <!-- Status Filter -->
      <div>
        <label class="block text-xs font-medium text-muted-foreground mb-1">Status</label>
        <select
          :value="filters.status"
          @change="$emit('update:filters', { ...filters, status: $event.target.value as typeof filters.status })"
          class="w-full h-10 px-3 bg-background border border-input rounded-md text-sm focus-visible:ring-2 focus-visible:ring-ring"
        >
          <option value="all">All</option>
          <option value="pending">Pending</option>
          <option value="claimed">Claimed</option>
          <option value="declined">Declined</option>
        </select>
      </div>
    </div>

    <!-- Second row: Annotations filter, Unanswered checkbox, Buttons -->
    <div class="flex flex-wrap items-center gap-4">
      <!-- Annotations Filter -->
      <div>
        <label class="block text-xs font-medium text-muted-foreground mb-1">Annotations</label>
        <select
          :value="filters.hasAnnotations ?? 'all'"
          @change="handleAnnotationsChange($event)"
          class="w-full h-10 px-3 bg-background border border-input rounded-md text-sm focus-visible:ring-2 focus-visible:ring-ring"
          style="min-width: 150px;"
        >
          <option value="all">All</option>
          <option value="true">Has Annotations</option>
          <option value="false">No Annotations</option>
        </select>
      </div>


   

      <!-- Buttons -->
      <div class="flex items-center gap-2 ml-auto">
        <button
          @click="$emit('markRead')"
          class="h-9 px-3 bg-card border border-border rounded-md text-sm font-medium text-foreground hover:bg-muted transition-colors"
        >
          <Check class="w-4 h-4 mr-1 inline" />
          Mark All Read
        </button>
        <button
          @click="$emit('reset')"
          class="h-9 px-3 bg-card border border-border rounded-md text-sm font-medium text-foreground hover:bg-muted transition-colors"
        >
          Reset
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { Check } from 'lucide-vue-next'
import type { ClaimStatus } from '@/lib/annotations-schema'
import type { GuestInfo } from '@/lib/annotations-schema'

interface Filters {
  galleryId: number | null
  guestId: number | null
  companyId: number | null
  status: ClaimStatus | 'all'
  type: 'all' | 'like' | 'claim' | 'annotation'
  hasAnnotations: boolean | null
  unansweredOnly: boolean
}

interface Props {
  filters: Filters
  galleries?: Array<{ id: number; name: string }>
  guests?: GuestInfo[]
  companies?: Array<{ id: number; name: string }>
  loading?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  galleries: () => [],
  guests: () => [],
  companies: () => [],
  loading: false,
})

const emit = defineEmits<{
  'update:filters': [filters: Filters]
  apply: []
  reset: []
  markRead: []
}>()

const guestsLoading = computed(() => props.guests.length === 0 && props.filters.galleryId !== null)

function handleAnnotationsChange(event: Event) {
  const value = (event.target as HTMLSelectElement).value
  let newValue: boolean | null = null
  if (value === 'true') newValue = true
  else if (value === 'false') newValue = false
  emit('update:filters', { ...props.filters, hasAnnotations: newValue })
}
</script>
