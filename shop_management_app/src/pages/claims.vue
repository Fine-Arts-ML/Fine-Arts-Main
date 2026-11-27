<!-- Claims Dashboard Page - Admin claims management with filters -->
<template>
  <div class="claims-dashboard-page">
    <div class="page-header">
      <div>
        <h1 class="page-title">Claims Dashboard</h1>
        <p class="page-subtitle">Manage and track licensing claims</p>
      </div>
      <button @click="dashboard.fetchClaims()" class="refresh-btn" :disabled="dashboard.loading">
        <svg v-if="!dashboard.loading" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <polyline points="23 4 23 10 17 10"/>
          <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>
        </svg>
        <span>Refresh</span>
      </button>
    </div>

    <!-- Stats Cards -->
    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-value">{{ totalClaims }}</div>
        <div class="stat-label">Total Claims</div>
      </div>
      <div class="stat-card pending">
        <div class="stat-value">{{ pendingClaims }}</div>
        <div class="stat-label">Pending</div>
      </div>
      <div class="stat-card claimed">
        <div class="stat-value">{{ claimedClaims }}</div>
        <div class="stat-label">Claimed</div>
      </div>
      <div class="stat-card declined">
        <div class="stat-value">{{ declinedClaims }}</div>
        <div class="stat-label">Declined</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">{{ unansweredCount }}</div>
        <div class="stat-label">Unanswered</div>
      </div>
    </div>

    <!-- Claims Management -->
    <ClaimsManagement />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useClaimsDashboard } from '@/composables/useClaimsDashboard'
import ClaimsManagement from '@/components/admin/ClaimsManagement.vue'

definePageMeta({
  middleware: 'admin',
})

const dashboard = useClaimsDashboard()

const totalClaims = computed(() => dashboard.claims.value.length)
const pendingClaims = computed(() => dashboard.claims.value.filter(c => c.status === 'pending').length)
const claimedClaims = computed(() => dashboard.claims.value.filter(c => c.status === 'claimed').length)
const declinedClaims = computed(() => dashboard.claims.value.filter(c => c.status === 'declined').length)
const unansweredCount = computed(() => dashboard.claims.value.reduce((sum, c) => sum + c.unansweredCount, 0))

onMounted(() => {
  dashboard.fetchClaims()
})
</script>

<style scoped>
.claims-dashboard-page {
  max-width: 1400px;
  margin: 0 auto;
  padding: 24px;
}

.page-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 24px;
}

.page-title {
  margin: 0;
  font-size: 24px;
  font-weight: 600;
  color: var(--text-color, #333);
}

.page-subtitle {
  margin: 4px 0 0;
  font-size: 14px;
  color: var(--text-muted, #888);
}

.refresh-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 16px;
  background: white;
  border: 1px solid var(--border-color, #ddd);
  border-radius: 8px;
  cursor: pointer;
  font-size: 14px;
  color: var(--text-color, #333);
}

.refresh-btn:hover:not(:disabled) {
  background: var(--bg-hover, #f0f0f0);
}

.refresh-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.stats-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: 16px;
  margin-bottom: 24px;
}

.stat-card {
  background: var(--bg-card, #fff);
  border: 1px solid var(--border-color, #eee);
  border-radius: 12px;
  padding: 16px;
  text-align: center;
}

.stat-card.pending {
  border-color: #ffc107;
  background: #fffdf5;
}

.stat-card.claimed {
  border-color: #28a745;
  background: #f0fff4;
}

.stat-card.declined {
  border-color: #dc3545;
  background: #fff5f5;
}

.stat-value {
  font-size: 28px;
  font-weight: 700;
  color: var(--text-color, #333);
}

.stat-label {
  font-size: 13px;
  color: var(--text-muted, #888);
  margin-top: 4px;
}
</style>
