<!-- ClaimsManagement.vue - Admin claims overview dashboard -->
<template>
  <div class="claims-management">
    <div class="dashboard-header">
      <h2>Claims Management</h2>
      <button @click="refreshClaims" class="refresh-btn" :disabled="loading">
        <svg v-if="!loading" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <polyline points="23 4 23 10 17 10"/>
          <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>
        </svg>
        Refresh
      </button>
    </div>

    <ClaimsFilterBar
      :filters="dashboard.filters"
      @update:filters="dashboard.filters = $event"
      @apply="dashboard.fetchClaims()"
    />

    <ClaimsTable
      :claims="dashboard.claims"
      :filtered-claims="filteredClaims"
      :loading="dashboard.loading"
      @update:status="handleStatusUpdate"
      @view-annotations="handleViewAnnotations"
    />

    <!-- Annotation chat modal -->
    <div v-if="selectedClaim" class="annotation-modal-overlay" @click.self="selectedClaim = null">
      <div class="annotation-modal">
        <div class="modal-header">
          <h3>Annotation Chat - {{ selectedClaim.fileName }}</h3>
          <button class="close-btn" @click="selectedClaim = null">×</button>
        </div>
        <div class="modal-content">
          <p>Guest: {{ selectedClaim.displayName || selectedClaim.userName }}</p>
          <p>Status: <span :class="['status-badge', 'status-' + selectedClaim.status]">{{ selectedClaim.status }}</span></p>
          <p class="modal-actions">
            <select v-model="modalStatus" class="status-select">
              <option value="pending">Pending</option>
              <option value="claimed">Claimed</option>
              <option value="declined">Declined</option>
            </select>
            <button @click="updateModalStatus" class="save-btn">Update</button>
          </p>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useClaimsDashboard } from '@/composables/useClaimsDashboard'
import type { FilteredClaim, ClaimStatus } from '@/lib/annotations-schema'
import ClaimsFilterBar from './ClaimsFilterBar.vue'
import ClaimsTable from './ClaimsTable.vue'

const dashboard = useClaimsDashboard()

const filteredClaims = computed(() => dashboard.applyFilters())
const selectedClaim = ref<FilteredClaim | null>(null)
const modalStatus = ref<ClaimStatus>('pending')

async function refreshClaims() {
  await dashboard.fetchClaims()
}

async function handleStatusUpdate(claimId: number, status: ClaimStatus) {
  try {
    await dashboard.updateClaimStatus(claimId, status)
  } catch (err: any) {
    console.error('Failed to update claim status:', err)
  }
}

function handleViewAnnotations(claim: FilteredClaim) {
  selectedClaim.value = claim
  modalStatus.value = claim.status as ClaimStatus
}

async function updateModalStatus() {
  if (selectedClaim.value) {
    await dashboard.updateClaimStatus(selectedClaim.value.id, modalStatus.value)
    selectedClaim.value = null
  }
}
</script>

<style scoped>
.claims-management {
  border: 1px solid var(--border-color, #eee);
  border-radius: 8px;
  background: var(--bg-panel, #fff);
  overflow: hidden;
}

.dashboard-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 16px 20px;
  background: var(--bg-header, #f8f9fa);
  border-bottom: 1px solid var(--border-color, #eee);
}

.dashboard-header h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--text-color, #333);
}

.refresh-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  background: white;
  border: 1px solid var(--border-color, #ddd);
  border-radius: 6px;
  cursor: pointer;
  font-size: 13px;
  color: var(--text-color, #333);
}

.refresh-btn:hover:not(:disabled) {
  background: var(--bg-hover, #f0f0f0);
}

.refresh-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.modal-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 16px;
  border-bottom: 1px solid var(--border-color, #eee);
}

.modal-header h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}

.close-btn {
  background: none;
  border: none;
  font-size: 24px;
  cursor: pointer;
  color: var(--text-muted, #888);
  padding: 0 4px;
}

.close-btn:hover {
  color: var(--text-color, #333);
}

.modal-content {
  padding: 16px;
}

.status-badge {
  display: inline-block;
  padding: 4px 10px;
  border-radius: 12px;
  font-size: 12px;
  font-weight: 500;
  text-transform: capitalize;
}

.status-badge.status-pending {
  background: #fff3cd;
  color: #856404;
}

.status-badge.status-claimed {
  background: #d4edda;
  color: #155724;
}

.status-badge.status-declined {
  background: #f8d7da;
  color: #721c24;
}

.modal-actions {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-top: 12px;
}

.status-select {
  padding: 6px 10px;
  border: 1px solid var(--border-color, #ddd);
  border-radius: 6px;
}

.save-btn {
  padding: 6px 14px;
  background: var(--color-primary, #4a90d9);
  color: white;
  border: none;
  border-radius: 6px;
  cursor: pointer;
}

.save-btn:hover {
  background: var(--color-primary-dark, #357abd);
}

.annotation-modal-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
}

.annotation-modal {
  width: 500px;
  max-width: 90%;
  background: white;
  border-radius: 12px;
  overflow: hidden;
}
</style>
