<!-- ClaimsTable.vue - Claims list table with status management -->
<template>
  <div class="claims-table-wrapper">
    <table class="claims-table">
      <thead>
        <tr>
          <th>Gallery</th>
          <th>Image</th>
          <th>Guest</th>
          <th>Created</th>
          <th>Annotations</th>
          <th>Status</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        <tr v-if="loading" class="loading-row">
          <td colspan="7">Loading...</td>
        </tr>
        <tr v-else-if="!filteredClaims.length" class="empty-row">
          <td colspan="7">No claims match the current filters.</td>
        </tr>
        <tr v-for="claim in filteredClaims" :key="claim.id" class="claim-row">
          <td class="gallery-cell">{{ claim.galleryName }}</td>
          <td class="image-cell">
            <div class="image-preview" v-if="claim.previewUrl">
              <img :src="claim.previewUrl" :alt="claim.fileName" />
            </div>
            <span class="image-name">{{ claim.fileName }}</span>
          </td>
          <td class="user-cell">
            <div class="user-info">
              <div class="user-avatar">{{ claim.displayName?.charAt(0).toUpperCase() || '?' }}</div>
              <span>{{ claim.displayName || claim.userName }}</span>
            </div>
          </td>
          <td class="date-cell">{{ formatDate(claim.createdAt) }}</td>
          <td class="annotations-cell">
            <span :class="['badge', { has: claim.annotationsCount > 0 }]">
              {{ claim.annotationsCount }}
              <span v-if="claim.unansweredCount > 0" class="unread-count">({{ claim.unansweredCount }})</span>
            </span>
          </td>
          <td class="status-cell">
            <span :class="['status-badge', 'status-' + claim.status]">
              {{ claim.status }}
            </span>
          </td>
          <td class="actions-cell">
            <div class="action-buttons">
              <select
                v-if="claim.status !== 'claimed' && claim.status !== 'declined'"
                v-model="tempStatus[claim.id]"
                class="status-select"
              >
                <option value="claimed">Mark Claimed</option>
                <option value="declined">Mark Declined</option>
              </select>
              <button
                v-if="claim.status !== 'claimed' && claim.status !== 'declined'"
                @click="handleUpdateStatus(claim.id, tempStatus[claim.id] || 'claimed')"
                class="update-btn"
                :disabled="updating === claim.id"
              >
                {{ updating === claim.id ? '...' : 'Update' }}
              </button>
              <button @click="$emit('view-annotations', claim)" class="view-btn">
                View
              </button>
            </div>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import type { FilteredClaim } from '@/lib/annotations-schema'

const props = defineProps<{
  claims: FilteredClaim[]
  filteredClaims: FilteredClaim[]
  loading: boolean
}>()

const emit = defineEmits<{
  'update:status': [claimId: number, status: 'claimed' | 'declined']
  'view-annotations': [claim: FilteredClaim]
}>()

const tempStatus = ref<Record<number, string>>({})
const updating = ref<number | null>(null)

function formatDate(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString()
}

async function handleUpdateStatus(claimId: number, status: 'claimed' | 'declined') {
  updating.value = claimId
  try {
    emit('update:status', claimId, status)
  } finally {
    updating.value = null
  }
}
</script>

<style scoped>
.claims-table-wrapper {
  overflow-x: auto;
}

.claims-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
}

.claims-table th,
.claims-table td {
  padding: 10px 12px;
  text-align: left;
  border-bottom: 1px solid var(--border-color, #eee);
}

.claims-table th {
  background: var(--bg-header, #f8f9fa);
  font-weight: 600;
  color: var(--text-color, #333);
  font-size: 13px;
  position: sticky;
  top: 0;
}

.claims-table tbody tr:hover {
  background: var(--bg-hover, #f8f9fa);
}

.gallery-cell {
  font-weight: 500;
  max-width: 150px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.image-cell {
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: 200px;
}

.image-preview {
  width: 32px;
  height: 32px;
  border-radius: 4px;
  overflow: hidden;
  flex-shrink: 0;
}

.image-preview img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.image-name {
  max-width: 150px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.user-cell {
  max-width: 150px;
}

.user-info {
  display: flex;
  align-items: center;
  gap: 8px;
}

.user-avatar {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--color-primary, #4a90d9);
  color: white;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 600;
  flex-shrink: 0;
}

.date-cell {
  white-space: nowrap;
  font-size: 13px;
  color: var(--text-muted, #666);
}

.annotations-cell {
  text-align: center;
}

.badge {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 10px;
  background: var(--bg-badge, #e9ecef);
  font-size: 12px;
  font-weight: 500;
}

.badge.has {
  background: #cce5ff;
  color: #004085;
}

.unread-count {
  color: #dc3545;
  font-weight: 600;
}

.status-badge {
  display: inline-block;
  padding: 4px 10px;
  border-radius: 12px;
  font-size: 12px;
  font-weight: 500;
  text-transform: capitalize;
  white-space: nowrap;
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

.actions-cell {
  white-space: nowrap;
}

.action-buttons {
  display: flex;
  gap: 4px;
  align-items: center;
}

.status-select {
  padding: 4px 8px;
  border: 1px solid var(--border-color, #ddd);
  border-radius: 4px;
  font-size: 12px;
}

.update-btn, .view-btn {
  padding: 4px 10px;
  border-radius: 4px;
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}

.update-btn {
  background: var(--color-primary, #4a90d9);
  color: white;
  border: 1px solid var(--color-primary, #4a90d9);
}

.update-btn:hover:not(:disabled) {
  background: var(--color-primary-dark, #357abd);
}

.update-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.view-btn {
  background: white;
  color: var(--text-color, #333);
  border: 1px solid var(--border-color, #ddd);
}

.view-btn:hover {
  background: var(--bg-hover, #f0f0f0);
}

.loading-row, .empty-row {
  text-align: center;
  color: var(--text-muted, #888);
}
</style>
