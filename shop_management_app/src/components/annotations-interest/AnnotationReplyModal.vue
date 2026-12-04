<!-- Annotation Reply Modal for Annotations & Interest Dashboard -->
<template>
  <!-- Overlay -->
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
      @click.self="closeModal"
    >
      <!-- Modal content -->
      <div class="bg-card border border-border rounded-lg shadow-xl max-w-2xl w-full max-h-[80vh] flex flex-col">
        <!-- Header -->
        <div class="flex items-center justify-between px-6 py-4 border-b border-border">
          <div>
            <h3 class="text-lg font-semibold text-foreground">Reply to Annotation</h3>
            <p class="text-xs text-muted-foreground mt-1">
              {{ annotation?.displayName }} · {{ annotation?.galleryName }}
            </p>
          </div>
          <button
            @click="closeModal"
            class="h-8 w-8 rounded-md flex items-center justify-center hover:bg-muted transition-colors"
          >
            <X class="w-4 h-4 text-muted-foreground" />
          </button>
        </div>

        <!-- Thread messages -->
        <div
          ref="threadRef"
          class="flex-1 overflow-y-auto p-6 space-y-4"
        >
          <!-- Guest message (initial annotation) -->
          <div v-if="annotation" class="flex items-start gap-3">
            <div class="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
              <span class="text-xs font-medium text-primary">{{ getInitial(threadData?.initialDisplayName || annotation.displayName) }}</span>
            </div>
            <div class="max-w-[80%]">
              <div class="flex items-center gap-2 mb-1">
                <span class="text-sm font-medium text-foreground">{{ threadData?.initialDisplayName || annotation.displayName }}</span>
                <span class="text-xs text-muted-foreground">{{ formatDate(threadData?.createdAt || annotation.createdAt) }}</span>
              </div>
              <div class="bg-muted rounded-lg px-4 py-3 text-sm text-foreground">
                {{ threadData?.initialMessage || annotation.userName || 'No message content available' }}
              </div>
            </div>
          </div>

          <!-- Thread messages from thread prop -->
          <div
            v-for="msg in threadMessages"
            :key="msg.id"
            class="flex items-start gap-3"
            :class="{ 'flex-row-reverse': msg.isAdmin }"
          >
            <div
              class="w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0"
              :class="msg.isAdmin ? 'bg-primary text-primary-foreground' : 'bg-primary/10'"
            >
              <span class="text-xs font-medium" :class="msg.isAdmin ? 'text-primary-foreground' : 'text-primary'">
                {{ getInitial(msg.userName || msg.displayName) }}
              </span>
            </div>
            <div class="max-w-[80%]" :class="{ 'text-right': msg.isAdmin }">
              <div class="flex items-center gap-2 mb-1" :class="{ 'flex-row-reverse': msg.isAdmin }">
                <span class="text-sm font-medium text-foreground">{{ msg.displayName }}</span>
                <span class="text-xs text-muted-foreground">{{ formatDate(msg.createdAt) }}</span>
              </div>
              <div
                class="rounded-lg px-4 py-3 text-sm"
                :class="msg.isAdmin
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted text-foreground'"
              >
                {{ msg.message }}
              </div>
            </div>
          </div>

          <!-- Loading thread messages -->
          <div v-if="threadLoading" class="flex justify-center py-4">
            <Loader2 class="w-5 h-5 animate-spin text-muted-foreground" />
          </div>
        </div>

        <!-- Input area -->
        <div class="border-t border-border px-6 py-4">
          <div class="flex items-center gap-3">
            <textarea
              ref="inputRef"
              v-model="messageText"
              @keydown.enter.exact.prevent="sendMessage"
              placeholder="Type your reply..."
              class="flex-1 h-20 px-4 bg-background border border-input rounded-lg text-sm resize-none focus-visible:ring-2 focus-visible:ring-ring"
              rows="1"
            />
            <button
              @click="sendMessage"
              :disabled="!messageText.trim() || sending"
              class="h-full px-4 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:pointer-events-none flex items-center"
            >
              <Loader2 v-if="sending" class="w-4 h-4 animate-spin" />
              <Send v-else class="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, nextTick, watch, computed } from 'vue'
import { X, Send, Loader2 } from 'lucide-vue-next'
import type { ActivityItem, AnnotationThread } from '@/lib/annotations-schema'

interface Props {
  open: boolean
  annotation: ActivityItem | null
}

const props = withDefaults(defineProps<Props>(), {
  open: false,
  annotation: null,
})

const emit = defineEmits<{
  close: []
  send: [message: string, annotationId: number, onDone: () => void]
}>()

const messageText = ref('')
const sending = ref(false)
const threadLoading = ref(false)
const threadRef = ref<HTMLElement | null>(null)
const inputRef = ref<HTMLElement | null>(null)
const threadData = ref<AnnotationThread | null>(null)

// Get thread messages from the fetched thread data
// Exclude the first message (initial annotation) since it's already shown in the guest bubble above
// Messages from initialUserId are guest messages; all others are admin/user replies
const threadMessages = computed(() => {
  if (!threadData.value || threadData.value.messages.length === 0) return []
  const guestUserId = threadData.value.initialUserId
  // Skip the first message (initial annotation) - it's displayed in the guest bubble above
  return threadData.value.messages.slice(1).map(msg => ({
    ...msg,
    isAdmin: msg.userId !== guestUserId,
  }))
})

// Fetch thread data when modal opens
async function fetchThreadData(annotationId: number): Promise<void> {
  threadLoading.value = true
  threadData.value = null
  try {
    threadData.value = await $fetch(`/api/annotations/${annotationId}`)
  } catch (e: any) {
    console.error('[AnnotationReplyModal] Failed to fetch thread:', e)
    threadData.value = null
  } finally {
    threadLoading.value = false
  }
}

function closeModal() {
  emit('close')
  messageText.value = ''
}

async function sendMessage() {
  if (!messageText.value?.trim() || !props.annotation || sending.value) return

  sending.value = true
  const message = messageText.value.trim()
  const annotationId = props.annotation.id

  try {
    emit('send', message, annotationId, async () => {
      // After parent completes the reply, refresh thread data
      threadLoading.value = true
      try {
        threadData.value = await $fetch(`/api/annotations/${annotationId}`)
        messageText.value = ''
        await nextTick()
        scrollToBottom()
      } catch (e: any) {
        console.error('[AnnotationReplyModal] Failed to refresh thread:', e)
      } finally {
        threadLoading.value = false
      }
    })
  } finally {
    sending.value = false
  }
}

function getInitial(name: string): string {
  return (name || '?').charAt(0).toUpperCase()
}

function formatDate(dateStr: string): string {
  const date = new Date(dateStr)
  return date.toLocaleString()
}

function scrollToBottom() {
  if (threadRef.value) {
    threadRef.value.scrollTop = threadRef.value.scrollHeight
  }
}

// Auto-fetch thread data and focus input when modal opens
watch(() => props.open, async (isOpen) => {
  if (isOpen && props.annotation) {
    threadLoading.value = true
    try {
      threadData.value = await $fetch(`/api/annotations/${props.annotation.id}`)
    } catch (e: any) {
      console.error('[AnnotationReplyModal] Failed to fetch thread:', e)
      threadData.value = null
    } finally {
      threadLoading.value = false
    }
    await nextTick()
    inputRef.value?.focus()
    scrollToBottom()
  }
})
</script>
