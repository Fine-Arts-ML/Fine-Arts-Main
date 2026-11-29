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
              <span class="text-xs font-medium text-primary">{{ getInitial(annotation.displayName) }}</span>
            </div>
            <div class="max-w-[80%]">
              <div class="flex items-center gap-2 mb-1">
                <span class="text-sm font-medium text-foreground">{{ annotation.displayName }}</span>
                <span class="text-xs text-muted-foreground">{{ formatDate(annotation.createdAt) }}</span>
              </div>
              <div class="bg-muted rounded-lg px-4 py-3 text-sm text-foreground">
                View annotation thread for full message...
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

          <!-- Loading more messages -->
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
import { ref, nextTick, watch } from 'vue'
import { X, Send, Loader2 } from 'lucide-vue-next'
import type { ActivityItem } from '@/lib/annotations-schema'
import type { AnnotationMessageWithUser } from '@/lib/annotations-schema'

interface Props {
  open: boolean
  annotation: ActivityItem | null
  thread?: AnnotationMessageWithUser[]
}

const props = withDefaults(defineProps<Props>(), {
  open: false,
  annotation: null,
  thread: () => [],
})

const emit = defineEmits<{
  close: []
  send: [message: string, annotationId: number]
}>()

const messageText = ref('')
const sending = ref(false)
const threadLoading = ref(false)
const threadRef = ref<HTMLElement | null>(null)
const inputRef = ref<HTMLElement | null>(null)

const threadMessages = computed(() => {
  return (props.thread || []).map(msg => ({
    ...msg,
    isAdmin: false, // Will be determined by userId comparison
  }))
})

function closeModal() {
  emit('close')
  messageText.value = ''
}

async function sendMessage() {
  if (!messageText.trim() || !props.annotation || sending.value) return

  sending.value = true
  try {
    emit('send', messageText.value.trim(), props.annotation.id)
    messageText.value = ''
    await nextTick()
    scrollToBottom()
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

// Auto-focus input when modal opens
watch(() => props.open, async (isOpen) => {
  if (isOpen) {
    await nextTick()
    inputRef.value?.focus()
    scrollToBottom()
  }
})
</script>
