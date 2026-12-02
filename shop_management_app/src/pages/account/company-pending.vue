<script setup lang="ts">
import { EyeOff, RefreshCw } from 'lucide-vue-next'
import { useAuth } from '~/composables/useAuth'

const { user, isGuest } = useAuth()

definePageMeta({
  layout: 'default',
})

useHead({
  title: 'Company Assignment Pending - Art Management',
})

// Fetch user's company assignments
const companies = ref<any[]>([])
const loading = ref(true)

async function loadCompanies() {
  loading.value = true
  try {
    companies.value = await $fetch('/api/users/me/company')
  } catch (e: any) {
    console.error('Failed to load company assignments:', e)
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  loadCompanies()
})

function isGuestUser() {
  return isGuest.value || user.value?.role === 'guest'
}
</script>

<template>
  <div class="min-h-screen bg-background flex items-center justify-center p-6">
    <div class="max-w-md w-full">
      <!-- Card -->
      <div class="bg-card border border-border rounded-xl p-8 text-center">
        <!-- Icon -->
        <div class="w-16 h-16 rounded-full bg-yellow-100 dark:bg-yellow-900/30 flex items-center justify-center mx-auto mb-4">
          <EyeOff class="w-8 h-8 text-yellow-600 dark:text-yellow-400" />
        </div>

        <!-- Title -->
        <h2 class="text-xl font-bold text-foreground mb-2">
          <span v-if="isGuestUser()">Company Assignment Pending</span>
          <span v-else>Company Assignments</span>
        </h2>

        <!-- Description -->
        <p class="text-sm text-muted-foreground max-w-md mb-6">
          <template v-if="isGuestUser()">
            You are not yet assigned to a company. Your administrator needs to assign you to a company before you can access annotation features.
            Until then, you can still browse galleries but cannot participate in discussions.
          </template>
          <template v-else-if="companies.length === 0 && !loading">
            You are not assigned to any company yet. Please contact your administrator to be assigned.
          </template>
          <template v-else-if="companies.length > 0">
            You are assigned to {{ companies.length }} company{{ companies.length > 1 ? 'ies' : 'y' }}.
          </template>
        </p>

        <!-- Company List (for non-guests) -->
        <div v-if="!isGuestUser() && companies.length > 0" class="space-y-2 mb-6">
          <div
            v-for="company in companies"
            :key="company.companyId"
            class="flex items-center justify-between bg-muted rounded-lg px-4 py-2"
          >
            <span class="text-sm font-medium text-foreground">{{ company.companyName }}</span>
            <span :class="[
              'rounded-full px-2 py-0.5 text-xs font-medium',
              company.isActive
                ? 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300'
                : 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-300'
            ]">
              {{ company.isActive ? 'Active' : 'Inactive' }}
            </span>
          </div>
        </div>

        <!-- Loading State -->
        <div v-if="loading" class="flex items-center justify-center py-4">
          <RefreshCw class="w-5 h-5 animate-spin text-muted-foreground" />
        </div>

        <!-- Continue Button -->
        <NuxtLink
          to="/galleries"
          class="inline-block h-10 px-6 bg-primary text-primary-foreground hover:bg-primary/90 rounded-md text-sm font-medium transition-colors"
        >
          Continue to Galleries
        </NuxtLink>
      </div>
    </div>
  </div>
</template>
