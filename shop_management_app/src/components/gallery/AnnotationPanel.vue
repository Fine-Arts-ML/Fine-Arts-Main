<!-- AnnotationPanel.vue - Right sidebar panel for annotation chat.
     Two modes:
       - default (gallery page): full-screen fixed drawer with its own backdrop
       - embedded (inside a centered modal wrapper): renders as normal flow
         content filling the wrapper — a `fixed inset-0` root would escape the
         wrapper's layout, collapsing it to a 0-height bordered strip (the
         "rogue line" artifact) and double-darkening the backdrop -->
<template>
  <div
    v-if="isOpen"
    :class="embedded ? 'flex flex-col flex-1 min-h-0 w-full' : 'fixed inset-0 z-[1000] flex justify-end bg-black/30'"
    @click.self="!embedded && $emit('close')"
  >
    <div :class="embedded ? 'flex flex-col flex-1 min-h-0 overflow-hidden' : 'w-[400px] max-w-full h-full flex flex-col bg-white dark:bg-gray-900 shadow-xl'">
      <!-- Header -->
      <div class="flex items-center justify-between p-4 border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800">
        <div class="flex items-center gap-2">
          <!-- Back button when viewing a thread -->
          <button
            v-if="selectedThread"
            @click="selectedThread = null"
            class="p-1 rounded-md hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500 dark:text-gray-400 transition-colors"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <line x1="19" y1="12" x2="5" y2="12"/>
              <polyline points="12 19 5 12 12 5"/>
            </svg>
          </button>
          <h3 class="flex items-center gap-2 text-lg font-semibold text-gray-900 dark:text-gray-100">
            <svg v-if="!selectedThread" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
            </svg>
            {{ selectedThread ? 'Thread' : 'Annotations' }}
          </h3>
        </div>
        <div class="flex items-center gap-2">
          <span v-if="!selectedThread" class="text-xs text-gray-500 dark:text-gray-400 max-w-[200px] overflow-hidden text-ellipsis whitespace-nowrap">{{ fileName }}</span>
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

        <!-- Thread detail view -->
        <template v-else-if="selectedThread">
          <!-- Resolved banner -->
          <div v-if="selectedThread.isResolved" class="flex items-center gap-2 p-3 bg-green-50 dark:bg-green-900/20 border-b border-green-200 dark:border-green-800">
            <svg class="w-4 h-4 text-green-600 dark:text-green-400 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/>
              <polyline points="22 4 12 14.01 9 11.01"/>
            </svg>
            <span class="text-xs text-green-700 dark:text-green-300 font-medium">This thread has been resolved and is now read-only.</span>
          </div>
          <AnnotationThread
            :gallery-id="effectiveGalleryId"
            :image-id="effectiveImageId"
            :thread="selectedThread"
            :is-resolved="!!selectedThread.isResolved"
            :counterparty-name="isGuest ? (maintainerName || undefined) : undefined"
            @update="handleThreadUpdate"
          />
        </template>

        <!-- Thread list view -->
        <template v-else>
          <!-- Fetch error state — shown INSTEAD of the empty state so a failed
               bootstrap (e.g. invalid annotation id) is never mistaken for
               "no annotations yet" (silent dead end) -->
          <div v-if="error" class="text-center p-10">
            <AlertCircle class="w-12 h-12 text-red-500 dark:text-red-400 mx-auto mb-3" />
            <p class="text-red-700 dark:text-red-400 font-medium">Could not load annotations</p>
            <p class="text-sm text-gray-500 dark:text-gray-400 mt-1">{{ error }}</p>
          </div>

          <!-- Empty state -->
          <div v-else-if="!annotations.length" class="text-center p-10 text-gray-500 dark:text-gray-400">
            <p class="mb-4">{{ threadFilter === 'archived' ? 'No archived threads for this image.' : 'No annotations yet for this image.' }}</p>
            <!-- Composer is hidden in archived mode — resolved threads must not be
                 extended with new discussions; users start fresh threads from the
                 active view -->
            <form v-if="threadFilter === 'active' && (!isGuest || userCompanies.length > 0)" @submit.prevent="handleCreateAnnotation" class="flex flex-col gap-2">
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

          <!-- Thread list -->
          <div v-else class="flex flex-col">
            <button
              v-for="thread in sortedAnnotations"
              :key="thread.id"
              @click="selectedThread = thread"
              class="flex items-start gap-3 p-4 text-left hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors w-full"
            >
              <!-- Thread avatar (counterparty initial for guests) -->
              <div class="w-10 h-10 rounded-full bg-blue-100 dark:bg-blue-900/30 flex items-center justify-center flex-shrink-0">
                <span class="text-sm font-medium text-blue-600 dark:text-blue-400">
                  {{ ((isGuest && maintainerName) ? maintainerName : (thread.initialDisplayName || thread.initialUserName || '?')).charAt(0).toUpperCase() }}
                </span>
              </div>
              <!-- Thread info -->
              <div class="flex-1 min-w-0">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                    <!-- For guests, show the COUNTERPARTY (gallery maintainer) —
                         threads always target the maintainer, and showing the
                         guest their own name as "who is this thread with" is
                         unhelpful. Admins/users still see the thread starter. -->
                    <template v-if="isGuest && maintainerName">
                      {{ maintainerName }}
                    </template>
                    <template v-else>
                      {{ thread.initialDisplayName || thread.initialUserName || 'Unknown' }}
                    </template>
                  </span>
                  <span v-if="thread.isResolved" class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-green-100 text-green-800 dark:bg-green-900/50 dark:text-green-300 flex-shrink-0">
                    resolved
                  </span>
                  <span v-else-if="thread.hasUnanswered" class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-300 flex-shrink-0">
                    new
                  </span>
                </div>
                <p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5 line-clamp-2">
                  {{ thread.initialMessage }}
                </p>
                <div class="flex items-center gap-2 mt-1">
                  <span class="text-[11px] text-gray-400 dark:text-gray-500">
                    {{ thread.messageCount }} message{{ thread.messageCount !== 1 ? 's' : '' }}
                  </span>
                  <span class="text-[11px] text-gray-400 dark:text-gray-500">
                    {{ formatRelativeTime(thread.lastMessageAt) }}
                  </span>
                </div>
              </div>
              <!-- Arrow indicator -->
              <svg class="w-4 h-4 text-gray-400 flex-shrink-0 mt-1" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <polyline points="9 18 15 12 9 6"/>
              </svg>
            </button>

            <!-- Divider between existing threads and the new-thread composer
                 (hidden unless the panel is in ACTIVE-only mode — archived/all
                 views must not offer new threads) -->
            <div v-if="canCreateThread && threadFilter === 'active'" class="border-t border-gray-200 dark:border-gray-700"></div>

            <!-- New thread composer — available even when threads already exist.
                 Hidden unless the panel is in ACTIVE-only mode: resolved threads
                 must not be extended with new discussions; users start fresh
                 threads from the active view. -->
            <div v-if="canCreateThread && threadFilter === 'active'" class="p-4">
              <form @submit.prevent="handleCreateAnnotation" class="flex flex-col gap-2">
                <textarea
                  v-model="newMessage"
                  class="w-full rounded-lg p-3 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 font-sans resize-y focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-opacity-20"
                  placeholder="Start a new discussion"
                  rows="3"
                ></textarea>
                <button type="submit" class="self-end px-4 py-2 bg-blue-500 hover:bg-blue-600 text-white rounded-lg disabled:opacity-50 disabled:cursor-not-allowed transition-colors font-medium text-sm" :disabled="!newMessage.trim() || loading">
                  Start Discussion
                </button>
              </form>
            </div>
          </div>
        </template>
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
import { useAnnotationEvents } from '@/composables/useAnnotationEvents'
import { useGalleryAnnotationEvents } from '@/composables/useGalleryAnnotationEvents'

const props = defineProps<{
  galleryId?: number
  imageId?: number
  fileName?: string
  isOpen: boolean
  // Optional annotation ID for admin modal flow (bootstraps gallery/image context)
  annotationId?: number
  // Which threads to load: 'active' (default), 'archived' (resolved only), or 'all'
  threadFilter?: 'active' | 'archived' | 'all'
  // Embedded mode: render as flow content inside a centered modal wrapper
  // (no fixed overlay / own backdrop — the wrapper provides those)
  embedded?: boolean
}>()

const emit = defineEmits<{
  close: []
}>()

const { user, isGuest } = useAuth()
const { annotations, loading, fetchAnnotations, createAnnotation, error } = useAnnotations(
  computed(() => props.galleryId || 0),
  computed(() => props.imageId || 0),
  computed(() => props.annotationId || 0)
)

// DEBUG: log the fetched thread data to trace missing messages
watch(annotations, (list) => {
  console.log('[AnnotationPanel] annotations fetched:', (list || []).map((t: any) => ({
    id: t.id,
    messageCount: t.messageCount,
    messages: (t.messages || []).map((m: any) => ({ id: m.id, userId: m.userId, message: m.message })),
  })))
}, { deep: true, immediate: true })

const newMessage = ref('')
const selectedThread = ref<any | null>(null)

// Can the current user start a NEW thread on this image?
// Guests need a company assignment (same rule as the empty-state composer);
// admins/users can always create threads.
const canCreateThread = computed(() => !isGuest.value || userCompanies.value.length > 0)

// Effective gallery/image context.
// Guest flow: comes from props. Admin modal flow: the panel is bootstrapped
// from an annotationId and NO gallery/image props are passed, so the ids are
// derived from the fetched threads (each thread carries galleryId + fileId).
// Without this, AnnotationThread receives undefined galleryId/imageId and
// Vue logs prop type warnings (NaN).
const effectiveGalleryId = ref<number>(0)
const effectiveImageId = ref<number>(0)

function syncImageContext() {
  if (props.galleryId) effectiveGalleryId.value = Number(props.galleryId)
  if (props.imageId) effectiveImageId.value = Number(props.imageId)
  if (!effectiveGalleryId.value || !effectiveImageId.value) {
    const t = selectedThread.value || annotations.value[0]
    if (t) {
      if (t.galleryId != null) effectiveGalleryId.value = Number(t.galleryId)
      if (t.fileId != null) effectiveImageId.value = Number(t.fileId)
    }
  }
}

// DEBUG: trace selectedThread mutations (messages lost diagnosis)
watch(selectedThread, (t) => {
  if (!t) {
    console.log('[AnnotationPanel] selectedThread cleared')
    return
  }
  console.log('[AnnotationPanel] selectedThread set:', {
    id: t.id,
    messageCount: t.messageCount,
    messages: (t.messages || []).map((m: any) => ({ id: m.id, userId: m.userId, message: m.message })),
  })
}, { deep: true })

// Thread list sorted newest-first (most recent activity on top)
const sortedAnnotations = computed(() => {
  return [...annotations.value].sort((a: any, b: any) => {
    return new Date(b.lastMessageAt || b.createdAt || 0).getTime() - new Date(a.lastMessageAt || a.createdAt || 0).getTime()
  })
})

// Thread-level SSE for real-time updates (getter function so the ID is read at connect time)
const { lastMessage, lastDeleted, lastResolved, connect, disconnect } = useAnnotationEvents(() => selectedThread.value?.id || 0)

// Gallery-level SSE for badge updates while on the thread list view
// (uses the effective ids so the admin modal flow — which has no gallery/image
// props — also receives badge updates once the context is resolved)
const { lastMessage: galleryMessage, lastDeleted: galleryDeleted, connect: connectGallery, disconnect: disconnectGallery } =
  useGalleryAnnotationEvents(computed(() => effectiveGalleryId.value), computed(() => effectiveImageId.value))

// Company info for guests
const userCompanies = ref<Array<{ id: number; name: string }>>([])
const showGlobalNotice = ref(false)
const authReady = ref(false)

// Counterparty (gallery maintainer) display name — shown to guests in the
// thread viewer so they know WHO they are talking to. Threads always target
// the gallery maintainer, so this is resolved once per gallery.
const maintainerName = ref<string | null>(null)

async function loadMaintainerName(galleryId: number) {
  if (!galleryId) return
  try {
    const gallery = await $fetch<any>(`/api/galleries/${galleryId}`)
    maintainerName.value = gallery?.maintainerName || null
  } catch (e: any) {
    console.error('[AnnotationPanel] Load maintainer name error:', e)
  }
}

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

// Map the panel's threadFilter prop to the composable's resolved filter param
const resolvedFilterParam = computed<'false' | 'true' | 'all'>(() => {
  if (props.threadFilter === 'archived') return 'true'
  if (props.threadFilter === 'all') return 'all'
  return 'false'
})

// Fetch annotations when panel opens (immediate=true because v-if creates the
// component with isOpen already true, so the watcher would never fire otherwise)
watch(() => props.isOpen, async (isOpen) => {
  if (isOpen) {
    selectedThread.value = null
    await fetchAnnotations(resolvedFilterParam.value)
    // Resolve the gallery/image context (props or derived from the threads)
    syncImageContext()
    // Resolve the counterparty (gallery maintainer) for the thread viewer
    if (effectiveGalleryId.value) {
      void loadMaintainerName(effectiveGalleryId.value)
    }
    // Bootstrap selection (chat-button click):
    //  - exactly one thread → open it directly
    //  - MULTIPLE threads → show the thread PICKER and let the user choose,
    //    UNLESS exactly one thread has unread messages (then open that one
    //    directly — it's unambiguous where the new activity is)
    if (props.annotationId) {
      if (annotations.value.length === 1) {
        selectedThread.value = annotations.value[0]
      } else if (annotations.value.length > 1) {
        const threadsWithUnread = annotations.value.filter((t: any) => t.hasUnanswered)
        if (threadsWithUnread.length === 1) {
          // Single thread with new messages → open it directly
          selectedThread.value = threadsWithUnread[0]
        }
        // 0 or >1 threads with unread → picker (selectedThread stays null)
      }
    }
    // Connect gallery-level SSE for badge updates while on the list view
    connectGallery()
    // If auth is already ready, load companies immediately
    if (authReady.value) {
      await loadUserCompanies()
    }
    // Otherwise, loadUserCompanies will be triggered by the authReady watch
  } else {
    // Disconnect SSE when panel closes
    disconnect()
    disconnectGallery()
  }
}, { immediate: true })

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

// Connect thread-level SSE when a thread is selected
watch(selectedThread, (newThread) => {
  if (newThread && props.isOpen) {
    // Keep the gallery/image context in sync with the opened thread
    syncImageContext()
    connect()
    // Mark the thread as read so the "new" badge is cleared
    $fetch(`/api/annotations/${newThread.id}/read`, { method: 'POST' }).catch(() => {})
    // Update the badge in the thread list immediately
    const idx = annotations.value.findIndex((t: any) => t.id === newThread.id)
    if (idx !== -1) {
      annotations.value[idx] = { ...annotations.value[idx], hasUnanswered: false }
    }
  } else {
    disconnect()
  }
})

// React to thread-level new messages (when a thread is open)
watch(lastMessage, (newMsg) => {
  if (!newMsg) return

  // Case 1: User is currently viewing THIS thread → auto-mark as read (they're looking at it)
  if (selectedThread.value && selectedThread.value.id === newMsg.annotationId) {
    // Skip if this is the user's own message — AnnotationThread already appended
    // it optimistically; appending again here would create a duplicate bubble
    const currentUser = (user.value as any)?.id
    if (currentUser && newMsg.userId === currentUser) {
      selectedThread.value.messageCount = selectedThread.value.messages.length
      selectedThread.value.lastMessageAt = newMsg.createdAt
      return
    }
    const exists = selectedThread.value.messages.some((m: any) => m.id === newMsg.id)
    if (!exists) {
      selectedThread.value.messages.push(newMsg)
      selectedThread.value.messageCount = selectedThread.value.messages.length
      selectedThread.value.lastMessageAt = newMsg.createdAt
    }
    // Keep the badge cleared since the user is actively viewing the thread
    $fetch(`/api/annotations/${newMsg.annotationId}/read`, { method: 'POST' }).catch(() => {})
    const idx = annotations.value.findIndex((t: any) => t.id === newMsg.annotationId)
    if (idx !== -1) {
      annotations.value[idx] = { ...annotations.value[idx], hasUnanswered: false, messageCount: selectedThread.value.messageCount, lastMessageAt: newMsg.createdAt }
    }
    return
  }
})

// React to thread-level message deletions (a viewer deleted a message in this thread)
watch(lastDeleted, (event) => {
  if (!event) return
  const annotationId = event.annotationId
  const messageId = event.messageId
  if (!selectedThread.value || selectedThread.value.id !== annotationId) return

  const thread = selectedThread.value
  const idx = (thread.messages || []).findIndex((m: any) => Number(m.id) === Number(messageId))
  if (idx === -1) return // not present locally (e.g. already refetched) — ignore

  thread.messages.splice(idx, 1)
  thread.messageCount = thread.messages.length
  // If the deleted message was the latest, lastMessageAt needs a recompute —
  // take the newest remaining message, or fall back to the thread creation time
  if (thread.messages.length > 0) {
    thread.lastMessageAt = thread.messages[thread.messages.length - 1].createdAt
  } else {
    thread.lastMessageAt = thread.createdAt || thread.lastMessageAt
  }

  // Sync the list-view entry metadata too
  const listIdx = annotations.value.findIndex((t: any) => t.id === annotationId)
  if (listIdx !== -1) {
    annotations.value[listIdx] = {
      ...annotations.value[listIdx],
      messageCount: thread.messageCount,
      lastMessageAt: thread.lastMessageAt,
    }
  }
})

// React to thread resolution (someone resolved this thread — freeze the view)
watch(lastResolved, (event) => {
  if (!event) return
  const annotationId = event.annotationId
  if (!selectedThread.value || selectedThread.value.id !== annotationId) return

  // Mark the currently-open thread as resolved (banner + disabled input)
  selectedThread.value.isResolved = true
  selectedThread.value.resolvedAt = event.resolvedAt || new Date().toISOString()

  // Sync the list-view entry
  const listIdx = annotations.value.findIndex((t: any) => t.id === annotationId)
  if (listIdx !== -1) {
    annotations.value[listIdx] = { ...annotations.value[listIdx], isResolved: true }
  }
})

// React to gallery-level new messages (badge updates while on the list view)
watch(galleryMessage, (event) => {
  if (!event || !event.message) return
  const newMsg = event.message
  const annotationId = event.annotationId

  // If the user is viewing this thread, the thread-level handler already dealt with it
  if (selectedThread.value && selectedThread.value.id === annotationId) {
    return
  }

  // Otherwise (list view or different thread), re-apply the badge AND append the message
  // so opening the thread later shows the latest content without a refetch
  const idx = annotations.value.findIndex((t: any) => t.id === annotationId)
  if (idx !== -1) {
    const thread = annotations.value[idx]
    const exists = (thread.messages || []).some((m: any) => m.id === newMsg.id)
    if (!exists) {
      thread.messages = [...(thread.messages || []), newMsg]
    }
    annotations.value[idx] = {
      ...thread,
      hasUnanswered: true,
      messageCount: thread.messages.length,
      lastMessageAt: newMsg.createdAt,
    }
  }
})

// React to gallery-level message deletions (thread list view)
// Deletions affect counts/preview/ordering — refetch so the list stays
// consistent without client-side recomputation (low-frequency event).
watch(galleryDeleted, (event) => {
  if (!event || !event.annotationId) return
  // If the user is viewing this thread, the thread-level handler already dealt with it
  if (selectedThread.value && selectedThread.value.id === event.annotationId) {
    return
  }
  void fetchAnnotations()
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

async function handleThreadUpdate() {
  // Update the selected thread in place without triggering the global loading state
  // (fetchAnnotations sets loading=true which would hide the thread and cause flicker)
  if (!selectedThread.value) return
  try {
    const fresh = await $fetch(`/api/annotations/${selectedThread.value.id}`)
    // Merge fresh data into the existing thread object in place
    // NOTE: messages array intentionally NOT replaced — the message was already
    // appended optimistically by AnnotationThread; replacing re-renders all bubbles (flicker)
    selectedThread.value.messageCount = fresh.messageCount
    selectedThread.value.lastMessageAt = fresh.lastMessageAt
    selectedThread.value.hasUnanswered = fresh.hasUnanswered
    // Also update the thread entry in the list view
    const idx = annotations.value.findIndex((t: any) => t.id === selectedThread.value.id)
    if (idx !== -1) {
      // Update list entry metadata only — do not spread `fresh` (it would replace
      // the messages array and re-render the thread bubbles)
      annotations.value[idx] = { ...annotations.value[idx], messageCount: fresh.messageCount, lastMessageAt: fresh.lastMessageAt, hasUnanswered: fresh.hasUnanswered }
    }
  } catch (e) {
    console.error('[AnnotationPanel] Failed to refresh thread:', e)
  }
}

function formatRelativeTime(dateStr: string): string {
  const date = new Date(dateStr)
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const diffMins = Math.floor(diffMs / 60000)
  const diffHours = Math.floor(diffMs / 3600000)
  const diffDays = Math.floor(diffMs / 86400000)

  if (diffMins < 1) return 'just now'
  if (diffMins < 60) return `${diffMins}m ago`
  if (diffHours < 24) return `${diffHours}h ago`
  if (diffDays < 7) return `${diffDays}d ago`
  return date.toLocaleDateString()
}
</script>
