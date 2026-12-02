<!-- AnnotationPanel.vue - Right sidebar panel for annotation chat -->
<template>
  <div v-if="isOpen" class="fixed inset-0 z-[1000] flex justify-end bg-black/30" @click.self="$emit('close')">
    <div class="w-[400px] max-w-full h-full flex flex-col bg-white dark:bg-gray-900 shadow-xl">
      <!-- Header -->
      <div class="flex items-center justify-between p-4 border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800">
        <h3 class="flex items-center gap-2 text-lg font-semibold text-gray-900 dark:text-gray-100">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
          </svg>
          Annotations
        </h3>
        <div class="flex items-center gap-2">
          <span class="text-xs text-gray-500 dark:text-gray-400 max-w-[200px] overflow-hidden text-ellipsis whitespace-nowrap">{{ fileName }}</span>
          <button class="p-1 rounded-md hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500 dark:text-gray-400 transition-colors" @click="$emit('close')">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <line x1="18" y1="6" x2="6" y2="18"/>
              <line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>
      </div>

      <!-- Company info banner for guests -->
      <div v-if="isGuest && userCompanies.length > 0" class="flex items-center gap-2 p-2.5 bg-gray-100 dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 flex-wrap">
        <Building2 class="w-4 h-4" />
        <span class="text-xs text-gray-600 dark:text-gray-300">Viewing threads for:</span>
        <div class="flex gap-1 flex-wrap">
          <CompanyBadge
            v-for="company in userCompanies"
            :key="company.id"
            :companyName="company.name"
            :isActive="true"
          />
        </div>
        <span v-if="showGlobalNotice" class="text-xs text-gray-500 dark:text-gray-400 italic">
          + Global threads
        </span>
      </div>

      <!-- No-company warning for guests -->
      <div v-else-if="isGuest && userCompanies.length === 0" class="flex items-start gap-2 p-2.5 bg-yellow-50 dark:bg-yellow-900/20 border-b border-yellow-400 dark:border-yellow-700 text-yellow-800 dark:text-yellow-400">
        <AlertCircle class="w-4 h-4 mt-0.5" />
        <div>
          <span class="text-sm font-medium">No company assigned</span>
          <p class="text-xs mt-1 opacity-80">
            You need to be assigned to a company to see annotation threads. Please contact the administrator.
          </p>
        </div>
      </div>

      <!-- Panel Content -->
      <div class="flex-1 overflow-y-auto flex flex-col">
        <!-- Loading state -->
        <div v-if="loading" class="text-center p-10 text-gray-500 dark:text-gray-400">Loading annotations...</div>

        <!-- No company assigned state -->
        <div v-else-if="isGuest && userCompanies.length === 0" class="text-center p-10">
          <AlertCircle class="w-12 h-12 text-amber-500 dark:text-amber-400 mx-auto mb-3" />
          <p class="text-amber-700 dark:text-amber-400 font-medium">Company Assignment Required</p>
          <p class="text-sm text-gray-500 dark:text-gray-400 mt-1">
            You need to be assigned to a company to view and create annotation threads. Please contact the administrator.
          </p>
        </div>

        <!-- Empty state -->
        <div v-else-if="!annotations.length" class="text-center p-10 text-gray-500 dark:text-gray-400">
          <p class="mb-4">No annotations yet for this image.</p>
          <form v-if="!isGuest || userCompanies.length > 0" @submit.prevent="handleCreateAnnotation" class="flex flex-col gap-2">
            <textarea
              v-model="newMessage"
              class="w-full rounded-lg p-3 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 font-sans resize-y focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-opacity-20"
              placeholder="Write your first message to start a discussion..."
              rows="4"
            ></textarea>
            <button type="submit" class="px-4 py-2.5 bg-blue-500 hover:bg-blue-600 text-white rounded-lg disabled:opacity-50 disabled:cursor-not-allowed transition-colors font-medium" :disabled="!newMessage.trim() || loading">
              Start Discussion
            </button>
          </form>
        </div>

        <!-- Annotation threads list -->
        <div v-else class="flex flex-col">
          <AnnotationThread
            v-for="thread in annotations"
            :key="thread.id"
            :gallery-id="galleryId"
            :image-id="imageId"
            :thread="thread"
            @update="fetchAnnotations"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch, computed } from 'vue'
import { Building2, AlertCircle } from 'lucide-vue-next'
import AnnotationThread from './AnnotationThread.vue'
import CompanyBadge from './CompanyBadge.vue'
import { useAnnotations } from '@/composables/useAnnotations'
import { useAuth } from '@/composables/useAuth'

const props = defineProps<{
  galleryId: number
  imageId: number
  fileName?: string
  isOpen: boolean
}>()

const emit = defineEmits<{
  close: []
}>()

const { user, isGuest } = useAuth()
const { annotations, loading, fetchAnnotations, createAnnotation, error } = useAnnotations(
  computed(() => props.galleryId),
  computed(() => props.imageId)
)

const newMessage = ref('')

// Company info for guests
const userCompanies = ref<Array<{ id: number; name: string }>>([])
const showGlobalNotice = ref(false)
const authReady = ref(false)

async function loadUserCompanies() {
  if (!isGuest.value) {
    return
  }
  try {
    const assignments = await $fetch('/api/users/me/company')
    userCompanies.value = (assignments || []).map((a: any) => ({ id: a.companyId, name: a.companyName }))
    showGlobalNotice.value = userCompanies.value.length > 0
  } catch (e: any) {
    console.error('[AnnotationPanel] Load user companies error:', e)
  }
}

// Fetch annotations when panel opens
watch(() => props.isOpen, async (isOpen) => {
  if (isOpen) {
    await fetchAnnotations()
    // If auth is already ready, load companies immediately
    if (authReady.value) {
      await loadUserCompanies()
    }
    // Otherwise, loadUserCompanies will be triggered by the authReady watch
  }
})

// Watch for auth initialization: when user becomes available, load companies if guest
watch(user, (newUser) => {
  if (newUser && isGuest.value && !authReady.value) {
    authReady.value = true
    // If panel is already open, load companies now
    if (props.isOpen) {
      loadUserCompanies()
    }
  }
}, { immediate: true })

// Also watch for guest role resolution after auth is ready
watch(isGuest, (newIsGuest) => {
  if (newIsGuest && authReady.value && props.isOpen) {
    loadUserCompanies()
  }
})

async function handleCreateAnnotation() {
  if (!newMessage.value.trim()) return
  
  try {
    await createAnnotation(newMessage.value.trim())
    newMessage.value = ''
  } catch (err: any) {
    console.error('Failed to create annotation:', err)
  }
}
</script>
