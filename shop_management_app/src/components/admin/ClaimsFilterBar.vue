<!-- ClaimsFilterBar.vue - Filter controls for claims dashboard -->
<template>
  <div class="filter-bar">
    <div class="filter-group">
      <label class="filter-label" for="status-filter">Status</label>
      <select id="status-filter" v-model="localFilters.status" class="filter-select">
        <option value="all">All</option>
        <option value="pending">Pending</option>
        <option value="claimed">Claimed</option>
        <option value="declined">Declined</option>
      </select>
    </div>

    <div class="filter-group">
      <label class="filter-label" for="annotations-filter">Annotations</label>
      <select id="annotations-filter" v-model="localFilters.hasAnnotations" class="filter-select">
        <option :value="null">All</option>
        <option :value="true">Has Annotations</option>
        <option :value="false">No Annotations</option>
      </select>
    </div>

    <div class="filter-group checkbox-group">
      <label class="checkbox-label">
        <input
          type="checkbox"
          v-model="localFilters.unansweredOnly"
          class="checkbox-input"
        />
        <span>Unanswered only</span>
      </label>
    </div>

    <button @click="applyFilters" class="apply-btn">
      Apply Filters
    </button>
    <button @click="resetFilters" class="reset-btn">
      Reset
    </button>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import type { ClaimStatus } from '@/lib/annotations-schema'

const props = defineProps<{
  filters: {
    status: ClaimStatus | 'all'
    hasAnnotations: boolean | null
    unansweredOnly: boolean
  }
}>()

const emit = defineEmits<{
  'update:filters': [filters: {
    status: ClaimStatus | 'all'
    hasAnnotations: boolean | null
    unansweredOnly: boolean
  }]
  apply: []
}>()

const localFilters = ref({
  status: props.filters.status,
  hasAnnotations: props.filters.hasAnnotations,
  unansweredOnly: props.filters.unansweredOnly,
})

// Watch for prop changes and sync
watch(() => props.filters, (newFilters) => {
  localFilters.value = { ...newFilters }
}, { deep: true })

function applyFilters() {
  emit('update:filters', { ...localFilters.value })
  emit('apply')
}

function resetFilters() {
  localFilters.value = {
    status: 'all' as ClaimStatus | 'all',
    hasAnnotations: null,
    unansweredOnly: false,
  }
  emit('update:filters', localFilters.value)
  emit('apply')
}
</script>

<style scoped>
.filter-bar {
  display: flex;
  align-items: flex-end;
  gap: 12px;
  padding: 12px 16px;
  background: var(--bg-filter, #f8f9fa);
  border-bottom: 1px solid var(--border-color, #eee);
  flex-wrap: wrap;
}

.filter-group {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.filter-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-muted, #666);
}

.filter-select {
  padding: 6px 10px;
  border: 1px solid var(--border-color, #ddd);
  border-radius: 6px;
  font-size: 13px;
  background: white;
  min-width: 140px;
}

.filter-select:focus {
  outline: none;
  border-color: var(--color-primary, #4a90d9);
  box-shadow: 0 0 0 2px rgba(74, 144, 217, 0.2);
}

.checkbox-group {
  flex-direction: row;
  align-items: center;
  gap: 8px;
  padding-bottom: 6px;
}

.checkbox-input {
  width: 16px;
  height: 16px;
}

.apply-btn, .reset-btn {
  padding: 6px 14px;
  border-radius: 6px;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.2s ease;
}

.apply-btn {
  background: var(--color-primary, #4a90d9);
  color: white;
  border: 1px solid var(--color-primary, #4a90d9);
}

.apply-btn:hover {
  background: var(--color-primary-dark, #357abd);
}

.reset-btn {
  background: white;
  color: var(--text-color, #333);
  border: 1px solid var(--border-color, #ddd);
}

.reset-btn:hover {
  background: var(--bg-hover, #f0f0f0);
}
</style>
