<!-- ClaimButton.vue - Claim button with status badge for gallery images -->
<template>
  <div class="inline-block">
    <button
      class="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 cursor-pointer whitespace-nowrap"
      :class="statusClasses"
      :disabled="loading"
      @click="handleClaim"
      :title="claimTooltip"
    >
      <span class="flex items-center">
        <CircleCheck v-if="status === 'claimed'" class="w-3.5 h-3.5" />
        <CircleX v-else-if="status === 'declined'" class="w-3.5 h-3.5" />
        <Clock v-else-if="status === 'pending'" class="w-3.5 h-3.5" />
        <BookmarkPlus v-else class="w-3.5 h-3.5" />
      </span>
      <span>{{ claimLabel }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { CircleCheck, CircleX, Clock, BookmarkPlus } from 'lucide-vue-next'
import { useClaims } from '@/composables/useClaims'

const props = defineProps<{
  galleryId: number
  fileId: number
  existingClaimId?: number
  claimStatus?: 'pending' | 'claimed' | 'declined' | null
}>()

const emit = defineEmits<{
  update: []
}>()

const { createClaim, revokeClaim, updateClaimStatus, loading } = useClaims(
  computed(() => props.galleryId)
)

const status = computed(() => props.claimStatus || null)
const isClaimed = computed(() => status.value !== null)
// Guests can revoke their own claim only while it is still pending
const canRevoke = computed(() => status.value === 'pending')

// Status colors follow DESIGN_PLAN.md §5.5 badge status colors (light/dark)
const statusClasses = computed(() => {
  switch (status.value) {
    case 'pending':
      return 'bg-yellow-100 text-yellow-800 border-yellow-500 dark:bg-yellow-900/30 dark:text-yellow-300 hover:bg-yellow-200 dark:hover:bg-yellow-900/50'
    case 'claimed':
      return 'bg-green-100 text-green-800 border-green-500 dark:bg-green-900/30 dark:text-green-300 hover:bg-green-200 dark:hover:bg-green-900/50'
    case 'declined':
      return 'bg-red-100 text-red-800 border-red-500 dark:bg-red-900/30 dark:text-red-300 hover:bg-red-200 dark:hover:bg-red-900/50'
    default:
      return 'bg-background text-foreground border-input hover:bg-accent hover:text-accent-foreground'
  }
})

const claimLabel = computed(() => {
  switch (status.value) {
    case 'pending': return 'Pending'
    case 'claimed': return 'Claimed'
    case 'declined': return 'Declined'
    default: return 'Claim'
  }
})

const claimTooltip = computed(() => {
  switch (status.value) {
    case 'pending': return 'Click to revoke your claim'
    case 'claimed': return 'Claim has been settled'
    case 'declined': return 'Claim was declined'
    default: return 'Express interest in this image'
  }
})

async function handleClaim() {
  console.log('[ClaimButton] handleClaim called for fileId:', props.fileId, 'status:', status.value)
  try {
    if (canRevoke.value) {
      // Revoke the pending claim
      await revokeClaim(props.fileId)
      console.log('[ClaimButton] revokeClaim succeeded')
    } else if (!isClaimed.value) {
      // Create a new claim (allowed from 'declined' or no claim)
      await createClaim(props.fileId)
      console.log('[ClaimButton] createClaim succeeded')
    }
    emit('update')
  } catch (err: any) {
    console.error('[ClaimButton] Failed to handle claim:', err)
    if (err.status !== 409) { // Ignore conflict errors (already claimed)
      console.error('Failed to handle claim:', err)
    }
  }
}
</script>
