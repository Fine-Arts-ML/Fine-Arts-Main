<!-- CompanyAssignmentPanel.vue - Right sidebar panel for assigning companies to users -->
<template>
  <div v-show="isOpen" class="annotation-panel-overlay" @click.self="$emit('close')">
    <div class="annotation-panel">
      <div class="panel-header">
        <h3 class="panel-title">
          <Building2 class="w-4 h-4" />
          Company Assignment
        </h3>
        <div class="panel-header-right">
          <span class="user-label">{{ user?.displayName || user?.nextcloudUid }}</span>
          <button class="close-btn" @click="$emit('close')">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <line x1="18" y1="6" x2="6" y2="18"/>
              <line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>
      </div>

      <div class="panel-content">
        <!-- Loading state -->
        <div v-if="loading" class="loading-state">Loading companies...</div>

        <!-- No companies -->
        <div v-else-if="companies.length === 0" class="empty-state">
          <Building2 class="w-12 h-12 text-muted-foreground mx-auto mb-3" />
          <p class="text-muted-foreground">No companies created yet.</p>
          <NuxtLink to="/settings/app/companies" class="text-primary hover:underline mt-2 inline-block">
            Create a company
          </NuxtLink>
        </div>

        <!-- Companies list -->
        <div v-else class="companies-list">
          <h4 class="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">
            Assign to Company
          </h4>
          
          <!-- Available companies -->
          <div v-if="availableCompanies.length > 0" class="space-y-2 mb-6">
            <button
              v-for="company in availableCompanies"
              :key="company.id"
              @click="assignUserToCompany(company.id)"
              class="w-full flex items-center justify-between px-3 py-2 bg-card border border-border rounded-md hover:bg-muted/50 transition-colors text-left"
            >
              <div class="flex items-center gap-2">
                <Building2 class="w-4 h-4 text-muted-foreground" />
                <span class="text-sm text-foreground">{{ company.name }}</span>
              </div>
              <Plus class="w-4 h-4 text-muted-foreground" />
            </button>
          </div>

          <!-- Assigned companies -->
          <h4 class="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">
            Assigned Companies
          </h4>
          
          <div v-if="assignedCompanies.length > 0" class="space-y-2">
            <div
              v-for="company in assignedCompanies"
              :key="company.id"
              class="flex items-center justify-between px-3 py-2 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-md"
            >
              <div class="flex items-center gap-2">
                <Building2 class="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span class="text-sm text-blue-800 dark:text-blue-300">{{ company.name }}</span>
              </div>
              <button
                @click="removeUserFromCompany(company.id)"
                class="flex items-center gap-1 text-xs text-red-600 dark:text-red-400 hover:text-red-800 dark:hover:text-red-300 transition-colors"
              >
                <X class="w-3 h-3" />
                Remove
              </button>
            </div>
          </div>

          <div v-else class="text-sm text-muted-foreground italic py-2">
            Not assigned to any company
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue'
import { Building2, Plus, X } from 'lucide-vue-next'

interface User {
  id: number
  nextcloudUid: string
  displayName: string
}

interface Company {
  id: number
  name: string
  isActive: boolean
}

interface Props {
  isOpen: boolean
  user: User | null
}

const props = withDefaults(defineProps<Props>(), {
  isOpen: false,
  user: null,
})

const emit = defineEmits<{
  close: []
  update: []
}>()

const loading = ref(false)
const companies = ref<Company[]>([])
const assignedCompanyIds = ref<number[]>([])

const availableCompanies = computed(() => {
  return companies.value.filter(c => c.isActive && !assignedCompanyIds.value.includes(c.id))
})

const assignedCompanies = computed(() => {
  return companies.value.filter(c => assignedCompanyIds.value.includes(c.id))
})

async function loadCompanies() {
  loading.value = true
  try {
    const result = await $fetch('/api/companies')
    companies.value = Array.isArray(result) ? result : []
    if (companies.value.length === 0) {
      console.warn('[CompanyAssignmentPanel] No companies found. Make sure migration 008 has been run.')
    }
  } catch (e: any) {
    console.error('[CompanyAssignmentPanel] Load companies error:', e)
    console.error('[CompanyAssignmentPanel] Error status:', e?.statusCode)
    console.error('[CompanyAssignmentPanel] Error message:', e?.statusMessage)
  } finally {
    loading.value = false
  }
}

async function loadAssignedCompanies() {
  if (!props.user) return
  try {
    const result = await $fetch(`/api/users/${props.user.id}/company`)
    assignedCompanyIds.value = (result || []).map((a: any) => a.companyId)
  } catch (e: any) {
    console.error('[CompanyAssignmentPanel] Load assigned companies error:', e)
    assignedCompanyIds.value = []
  }
}

async function assignUserToCompany(companyId: number) {
  if (!props.user) return
  try {
    await $fetch(`/api/users/${props.user.id}/company`, {
      method: 'POST',
      body: { companyId },
    })
    assignedCompanyIds.value.push(companyId)
    emit('update')
  } catch (e: any) {
    console.error('[CompanyAssignmentPanel] Assign user to company error:', e)
  }
}

async function removeUserFromCompany(companyId: number) {
  if (!props.user) return
  try {
    await $fetch(`/api/users/${props.user.id}/company`, {
      method: 'DELETE',
      query: { companyId: String(companyId) },
    })
    assignedCompanyIds.value = assignedCompanyIds.value.filter(id => id !== companyId)
    emit('update')
  } catch (e: any) {
    console.error('[CompanyAssignmentPanel] Remove user from company error:', e)
  }
}

// Load data when panel opens
watch(
  () => [props.isOpen, props.user?.id],
  async ([isOpen], [prevOpen]) => {

    if (isOpen && props.user && isOpen !== prevOpen) {
      await loadCompanies()
      await loadAssignedCompanies()
    }
  }
)

onMounted(() => {
  
})
</script>

<style scoped>
.annotation-panel-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.5);
  z-index: 50;
  display: flex;
  justify-content: flex-end;
}

.annotation-panel {
  width: 400px;
  max-width: 100vw;
  height: 100vh;
  background: hsl(var(--card));
  color: hsl(var(--foreground));
  border-left: 1px solid hsl(var(--border));
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px;
  border-bottom: 1px solid hsl(var(--border));
  background: hsl(var(--background));
  opacity: 0.95;
}

.panel-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: hsl(var(--foreground));
}

.panel-header-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.user-label {
  font-size: 12px;
  color: hsl(var(--muted-foreground));
  max-width: 150px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.close-btn {
  background: none;
  border: none;
  cursor: pointer;
  padding: 4px;
  color: hsl(var(--muted-foreground));
  border-radius: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.close-btn:hover {
  background: hsl(var(--muted));
  color: hsl(var(--foreground));
}

.panel-content {
  flex: 1;
  overflow-y: auto;
  padding: 16px;
}

.loading-state, .empty-state {
  text-align: center;
  padding: 40px 20px;
  color: hsl(var(--muted-foreground));
}

.companies-list {
  display: flex;
  flex-direction: column;
}

@media (max-width: 768px) {
  .annotation-panel {
    width: 100vw;
  }
}
</style>
