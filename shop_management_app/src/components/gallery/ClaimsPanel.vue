<!-- ClaimsPanel.vue - Overview of liked and claimed items for a gallery -->
<template>
  <div class="claims-panel">
    <div class="panel-tabs">
      <button
        :class="['tab-btn', { active: activeTab === 'likes' }]"
        @click="activeTab = 'likes'"
      >
        Likes ({{ likesList.length }})
      </button>
      <button
        :class="['tab-btn', { active: activeTab === 'claims' }]"
        @click="activeTab = 'claims'"
      >
        Claims ({{ claimsList.length }})
      </button>
    </div>

    <div class="panel-content">
      <!-- Loading state -->
      <div v-if="loading" class="loading-state">Loading...</div>

      <!-- Likes tab -->
      <div v-else-if="activeTab === 'likes'" class="tab-content">
        <div v-if="!likesList.length" class="empty-state">
          <p>No likes yet for images in this gallery.</p>
        </div>
        <div v-else class="item-list">
          <div v-for="like in likesList" :key="like.userId" class="list-item">
            <div class="user-avatar">{{ like.displayName?.charAt(0).toUpperCase() || '?' }}</div>
            <div class="item-info">
              <span class="user-name">{{ like.displayName || like.userName }}</span>
              <span class="item-time">{{ formatDate(like.createdAt) }}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Claims tab -->
      <div v-else class="tab-content">
        <div v-if="!claimsList.length" class="empty-state">
          <p>No claims yet for images in this gallery.</p>
        </div>
        <div v-else class="item-list">
          <div v-for="claim in claimsList" :key="claim.id" class="list-item">
            <div class="user-avatar">{{ claim.displayName?.charAt(0).toUpperCase() || '?' }}</div>
            <div class="item-info">
              <span class="user-name">{{ claim.displayName || claim.userName }}</span>
              <div class="claim-status" :class="'status-' + claim.status">
                {{ claim.status }}
              </div>
              <span class="item-time">{{ formatDate(claim.createdAt) }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useLikes } from '@/composables/useLikes'
import { useClaims } from '@/composables/useClaims'

const props = defineProps<{
  galleryId: number
  imageId: number
}>()

const activeTab = ref<'likes' | 'claims'>('likes')

const { likes, fetchLikes, loading: likesLoading } = useLikes(
  computed(() => props.galleryId),
  computed(() => props.imageId)
)

const { claims: claimData, fetchClaims, loading: claimsLoading } = useClaims(
  computed(() => props.galleryId)
)

// Note: For per-image claims, we filter from the gallery-level claims
const likesList = computed(() => likes.value)
const claimsList = computed(() => claimData.value)

const loading = computed(() => likesLoading.value || claimsLoading.value)

async function refreshData() {
  await Promise.all([fetchLikes(), fetchClaims()])
}

function formatDate(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString()
}
</script>

<style scoped>
.claims-panel {
  border: 1px solid var(--border-color, #eee);
  border-radius: 8px;
  overflow: hidden;
  background: var(--bg-panel, #fff);
}

.panel-tabs {
  display: flex;
  border-bottom: 1px solid var(--border-color, #eee);
}

.tab-btn {
  flex: 1;
  padding: 12px;
  border: none;
  background: var(--bg-tab, #f8f9fa);
  cursor: pointer;
  font-size: 14px;
  font-weight: 500;
  color: var(--text-muted, #888);
  transition: all 0.2s ease;
}

.tab-btn.active {
  background: var(--bg-tab-active, #fff);
  color: var(--text-color, #333);
  border-bottom: 2px solid var(--color-primary, #4a90d9);
}

.tab-btn:hover:not(.active) {
  background: var(--bg-hover, #f0f0f0);
}

.panel-content {
  max-height: 400px;
  overflow-y: auto;
}

.loading-state, .empty-state {
  text-align: center;
  padding: 30px 20px;
  color: var(--text-muted, #888);
}

.tab-content {
  padding: 8px 0;
}

.item-list {
  display: flex;
  flex-direction: column;
}

.list-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 16px;
  transition: background 0.2s ease;
}

.list-item:hover {
  background: var(--bg-hover, #f8f9fa);
}

.user-avatar {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: var(--color-primary, #4a90d9);
  color: white;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  font-weight: 600;
  flex-shrink: 0;
}

.item-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.user-name {
  font-size: 14px;
  font-weight: 500;
  color: var(--text-color, #333);
}

.claim-status {
  font-size: 12px;
  font-weight: 500;
  text-transform: capitalize;
  display: inline-block;
  padding: 2px 8px;
  border-radius: 10px;
  width: fit-content;
}

.claim-status.status-pending {
  background: #fff3cd;
  color: #856404;
}

.claim-status.status-claimed {
  background: #d4edda;
  color: #155724;
}

.claim-status.status-declined {
  background: #f8d7da;
  color: #721c24;
}

.item-time {
  font-size: 12px;
  color: var(--text-muted, #888);
}
</style>
