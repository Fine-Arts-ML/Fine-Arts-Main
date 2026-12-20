<script setup lang="ts">
import { ref, onMounted, computed } from 'vue'
import { Building2, Plus, Edit2, Trash2, RefreshCw, Search } from 'lucide-vue-next'
import Button from '~/components/ui/Button.vue'

const { isAdmin, isAuthenticated } = useAuth()

definePageMeta({
  layout: 'default',
  middleware: 'admin',
})

useHead({
  title: 'Company Management - Art Management',
})

// State
interface Company {
  id: number
  name: string
  domain: string | null
  emailRegex: string | null
  isActive: boolean
  memberCount: number
  createdAt: string
}

const companies = ref<Company[]>([])
const loading = ref(false)
const searchQuery = ref('')
const showCreateModal = ref(false)
const showEditModal = ref(false)
const selectedCompany = ref<Company | null>(null)
const showDeleteConfirm = ref(false)
const deletingId = ref<number | null>(null)
const error = ref<string | null>(null)
const successMessage = ref<string | null>(null)

// Form state for create/edit
const formName = ref('')
const formDomain = ref('')
const formEmailRegex = ref('')
const formIsActive = ref(true)

// Computed
const filteredCompanies = computed(() => {
  if (!searchQuery.value) return companies.value
  const q = searchQuery.value.toLowerCase()
  return companies.value.filter(c =>
    c.name.toLowerCase().includes(q) ||
    (c.domain && c.domain.toLowerCase().includes(q))
  )
})

async function loadCompanies() {
  loading.value = true
  error.value = null
  try {
    companies.value = await $fetch('/api/companies')
  } catch (e: any) {
    error.value = e?.statusMessage || 'Failed to load companies'
  } finally {
    loading.value = false
  }
}

function openCreateModal() {
  resetForm()
  showCreateModal.value = true
}

function openEditModal(company: Company) {
  selectedCompany.value = company
  formName.value = company.name
  formDomain.value = company.domain || ''
  formEmailRegex.value = company.emailRegex || ''
  formIsActive.value = company.isActive
  showEditModal.value = true
}

async function handleCreate() {
  if (!formName.value.trim()) return
  try {
    await $fetch('/api/companies', {
      method: 'POST',
      body: {
        name: formName.value,
        domain: formDomain.value.trim() || null,
        emailRegex: formEmailRegex.value.trim() || null,
      },
    })
    showCreateModal.value = false
    resetForm()
    await loadCompanies()
    showSuccess(`Company "${formName.value}" created successfully`)
  } catch (e: any) {
    error.value = e?.statusMessage || 'Failed to create company'
  }
}

async function handleUpdate() {
  if (!selectedCompany.value || !formName.value.trim()) return
  try {
    await $fetch(`/api/companies/${selectedCompany.value.id}`, {
      method: 'PUT',
      body: {
        name: formName.value,
        domain: formDomain.value.trim() || null,
        emailRegex: formEmailRegex.value.trim() || null,
        isActive: formIsActive.value,
      },
    })
    showEditModal.value = false
    resetForm()
    await loadCompanies()
    showSuccess(`Company "${formName.value}" updated successfully`)
  } catch (e: any) {
    error.value = e?.statusMessage || 'Failed to update company'
  }
}

async function handleDeactivate(company: Company) {
  try {
    await $fetch(`/api/companies/${company.id}`, { method: 'DELETE' })
    await loadCompanies()
    showSuccess(`Company "${company.name}" deactivated`)
  } catch (e: any) {
    error.value = e?.statusMessage || 'Failed to deactivate company'
  }
}

function resetForm() {
  formName.value = ''
  formDomain.value = ''
  formEmailRegex.value = ''
  formIsActive.value = true
  selectedCompany.value = null
}

function showSuccess(message: string) {
  successMessage.value = message
  setTimeout(() => { successMessage.value = null }, 3000)
}

onMounted(() => {
  loadCompanies()
})
</script>

<template>
  <div class="p-6 max-w-7xl mx-auto">
    <!-- Header -->
    <div class="flex items-center justify-between mb-6">
      <div>
        <h1 class="text-2xl font-semibold text-foreground">Company Management</h1>
        <p class="text-sm text-muted-foreground mt-1">Manage organizational entities and their domain associations</p>
      </div>
      <Button @click="openCreateModal" class="bg-primary text-primary-foreground hover:bg-primary/90 rounded-md text-sm font-medium transition-colors">
        <Plus class="w-4 h-4 mr-2" />
        New Company
      </Button>
    </div>

    <!-- Success/Error Messages -->
    <div v-if="successMessage" class="mb-4 p-3 bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300 rounded-lg text-sm">
      {{ successMessage }}
    </div>
    <div v-if="error" class="mb-4 p-3 bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300 rounded-lg text-sm flex items-center justify-between">
      <span>{{ error }}</span>
      <button @click="error = null" class="text-red-600 dark:text-red-400">&times;</button>
    </div>

    <!-- Search Bar -->
    <div class="mb-4 flex items-center gap-2">
      <div class="relative flex-1">
        <Search class="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <input
          v-model="searchQuery"
          type="text"
          placeholder="Search companies..."
          class="h-10 border border-input bg-background rounded-md pl-10 pr-3 py-2 text-sm w-full"
        />
      </div>
    </div>

    <!-- Loading State -->
    <div v-if="loading" class="flex items-center justify-center py-12">
      <RefreshCw class="w-6 h-6 animate-spin text-muted-foreground" />
    </div>

    <!-- Companies Table -->
    <div v-else class="bg-card border border-border rounded-lg overflow-hidden">
      <table class="w-full">
        <thead class="bg-muted text-muted-foreground text-xs font-semibold uppercase tracking-wider">
          <tr>
            <th class="px-4 py-3 text-left">Name</th>
            <th class="px-4 py-3 text-left">Domain</th>
            <th class="px-4 py-3 text-left hidden md:table-cell">Email Regex</th>
            <th class="px-4 py-3 text-center">Members</th>
            <th class="px-4 py-3 text-center">Status</th>
            <th class="px-4 py-3 text-right">Actions</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="company in filteredCompanies"
            :key="company.id"
            class="border-b border-border hover:bg-muted/50 text-sm"
          >
            <td class="px-4 py-3 font-medium text-foreground">{{ company.name }}</td>
            <td class="px-4 py-3 text-muted-foreground">{{ company.domain || '—' }}</td>
            <td class="px-4 py-3 text-muted-foreground hidden md:table-cell">{{ company.emailRegex || '—' }}</td>
            <td class="px-4 py-3 text-center">{{ company.memberCount }}</td>
            <td class="px-4 py-3 text-center">
              <span :class="[
                'rounded-full px-2.5 py-0.5 text-xs font-medium',
                company.isActive
                  ? 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300'
                  : 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-300'
              ]">
                {{ company.isActive ? 'Active' : 'Inactive' }}
              </span>
            </td>
            <td class="px-4 py-3 text-right">
              <div class="flex items-center justify-end gap-1">
                <button
                  @click="openEditModal(company)"
                  class="h-9 w-9 flex items-center justify-center rounded-md hover:bg-accent text-muted-foreground"
                  :title="'Edit ' + company.name"
                >
                  <Edit2 class="w-4 h-4" />
                </button>
                <button
                  v-if="company.isActive"
                  @click="showDeleteConfirm = true; deletingId = company.id"
                  class="h-9 w-9 flex items-center justify-center rounded-md hover:bg-accent text-red-500 dark:text-red-400"
                  :title="'Deactivate ' + company.name"
                >
                  <Trash2 class="w-4 h-4" />
                </button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>

      <!-- Empty State -->
      <div v-if="filteredCompanies.length === 0" class="p-12 text-center text-muted-foreground">
        <Building2 class="w-12 h-12 mx-auto mb-3 opacity-50" />
        <p class="text-lg font-medium mb-1">No companies found</p>
        <p class="text-sm">Add a company to start organizing your guests</p>
      </div>
    </div>

    <!-- Create Modal -->
    <div v-if="showCreateModal" class="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div class="bg-card border border-border rounded-lg shadow-xl max-w-lg w-full">
        <div class="border-b border-border px-6 py-4">
          <h2 class="text-lg font-semibold text-foreground">New Company</h2>
        </div>
        <form @submit.prevent="handleCreate" class="p-6 space-y-4">
          <div>
            <label class="text-sm font-medium text-foreground mb-1 block">Company Name *</label>
            <input v-model="formName" type="text" required placeholder="e.g., Acme Corp"
              class="h-10 border border-input bg-background rounded-md px-3 py-2 text-sm w-full" />
          </div>
          <div>
            <label class="text-sm font-medium text-foreground mb-1 block">Email Domain (optional)</label>
            <input v-model="formDomain" type="text" placeholder="e.g., acme.com"
              class="h-10 border border-input bg-background rounded-md px-3 py-2 text-sm w-full" />
            <p class="text-xs text-muted-foreground mt-1">Used for auto-assignment on login</p>
          </div>
          <div>
            <label class="text-sm font-medium text-foreground mb-1 block">Email Regex (optional)</label>
            <input v-model="formEmailRegex" type="text" placeholder="e.g., .*@acme\\.com"
              class="h-10 border border-input bg-background rounded-md px-3 py-2 text-sm w-full" />
          </div>
          <div class="flex justify-end gap-2 pt-2">
            <button type="button" @click="showCreateModal = false; resetForm()"
              class="h-10 px-4 border border-input bg-background hover:bg-accent rounded-md text-sm font-medium">
              Cancel
            </button>
            <button type="submit" :disabled="!formName.trim()"
              class="h-10 px-4 bg-primary text-primary-foreground hover:bg-primary/90 rounded-md text-sm font-medium disabled:opacity-50">
              Create
            </button>
          </div>
        </form>
      </div>
    </div>

    <!-- Edit Modal -->
    <div v-if="showEditModal" class="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div class="bg-card border border-border rounded-lg shadow-xl max-w-lg w-full">
        <div class="border-b border-border px-6 py-4">
          <h2 class="text-lg font-semibold text-foreground">Edit Company</h2>
        </div>
        <form @submit.prevent="handleUpdate" class="p-6 space-y-4">
          <div>
            <label class="text-sm font-medium text-foreground mb-1 block">Company Name *</label>
            <input v-model="formName" type="text" required
              class="h-10 border border-input bg-background rounded-md px-3 py-2 text-sm w-full" />
          </div>
          <div>
            <label class="text-sm font-medium text-foreground mb-1 block">Email Domain</label>
            <input v-model="formDomain" type="text" placeholder="e.g., acme.com"
              class="h-10 border border-input bg-background rounded-md px-3 py-2 text-sm w-full" />
          </div>
          <div>
            <label class="text-sm font-medium text-foreground mb-1 block">Email Regex</label>
            <input v-model="formEmailRegex" type="text" placeholder="e.g., .*@acme\\.com"
              class="h-10 border border-input bg-background rounded-md px-3 py-2 text-sm w-full" />
          </div>
          <div class="flex items-center gap-2">
            <input v-model="formIsActive" type="checkbox" id="isActive"
              class="h-4 w-4 rounded border-border text-primary focus:ring-ring" />
            <label for="isActive" class="text-sm text-foreground">Active</label>
          </div>
          <div class="flex justify-end gap-2 pt-2">
            <button type="button" @click="showEditModal = false; resetForm()"
              class="h-10 px-4 border border-input bg-background hover:bg-accent rounded-md text-sm font-medium">
              Cancel
            </button>
            <button type="submit" :disabled="!formName.trim()"
              class="h-10 px-4 bg-primary text-primary-foreground hover:bg-primary/90 rounded-md text-sm font-medium disabled:opacity-50">
              Save
            </button>
          </div>
        </form>
      </div>
    </div>

    <!-- Delete Confirmation Modal -->
    <div v-if="showDeleteConfirm && deletingId" class="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div class="bg-card border border-border rounded-lg shadow-xl max-w-md w-full p-6">
        <h3 class="text-lg font-semibold text-foreground mb-2">Deactivate Company?</h3>
        <p class="text-sm text-muted-foreground mb-4">
          This will deactivate the company. Existing annotation threads will be preserved but users will no longer be assignable to this company.
        </p>
        <div class="flex justify-end gap-2">
          <button @click="showDeleteConfirm = false; deletingId = null"
            class="h-10 px-4 border border-input bg-background hover:bg-accent rounded-md text-sm font-medium">
            Cancel
          </button>
          <button @click="handleDeactivate(companies.find(c => c.id === deletingId)!); showDeleteConfirm = false; deletingId = null"
            class="h-10 px-4 bg-destructive text-destructive-foreground hover:bg-destructive/90 rounded-md text-sm font-medium">
            Deactivate
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
