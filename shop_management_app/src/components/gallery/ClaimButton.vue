<!-- ClaimButton.vue - Claim button with status badge for gallery images -->
<template>
  <div class="claim-button-wrapper">
    <button
      :class="['claim-button', `status-${status}`, { loading }]"
      :disabled="loading"
      @click="handleClaim"
      :title="claimTooltip"
    >
      <span class="claim-icon">
        <svg v-if="status === 'claimed'" width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
          <path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41L9 16.17z"/>
        </svg>
        <svg v-else-if="status === 'declined'" width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
          <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12 19 6.41z"/>
        </svg>
        <svg v-else width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
          <path d="M2 20h20v-4H2v4zm2-3h2v2H4v-2zM2 4v4h20V4H2zm4 3H4V5h2v2zm-4 7h20v-4H2v4zm2-3h2v2H4v-2z"/>
        </svg>
      </span>
      <span class="claim-label">{{ claimLabel }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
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

const { createClaim, updateClaimStatus, loading } = useClaims(
  computed(() => props.galleryId)
)

const status = computed(() => props.claimStatus || null)
const isClaimed = computed(() => status.value !== null)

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
    case 'pending': return 'Claim is pending'
    case 'claimed': return 'Claim has been settled'
    case 'declined': return 'Claim was declined'
    default: return 'Express interest in this image'
  }
})

async function handleClaim() {
  try {
    if (!isClaimed.value) {
      await createClaim(props.fileId)
    }
    emit('update')
  } catch (err: any) {
    if (err.status !== 409) { // Ignore conflict errors (already claimed)
      console.error('Failed to handle claim:', err)
    }
  }
}
</script>

<style scoped>
.claim-button-wrapper {
  display: inline-block;
}

.claim-button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  border: 1px solid var(--border-color, #ddd);
  border-radius: 16px;
  cursor: pointer;
  font-size: 13px;
  font-weight: 500;
  transition: all 0.2s ease;
}

.claim-button.status-none {
  background: white;
  color: var(--text-color, #333);
  border-color: var(--border-color, #ddd);
}

.claim-button.status-pending {
  background: #fff3cd;
  color: #856404;
  border-color: #ffc107;
}

.claim-button.status-claimed {
  background: #d4edda;
  color: #155724;
  border-color: #28a745;
}

.claim-button.status-declined {
  background: #f8d7da;
  color: #721c24;
  border-color: #dc3545;
}

.claim-button:hover:not(:disabled) {
  filter: brightness(0.95);
  transform: translateY(-1px);
}

.claim-button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.claim-icon {
  display: flex;
  align-items: center;
}

.claim-label {
  white-space: nowrap;
}
</style>
