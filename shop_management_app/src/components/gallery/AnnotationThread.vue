<!-- AnnotationThread.vue - Individual annotation thread with messages -->
<template>
  <div class="annotation-thread flex flex-col h-full">
    <!-- Thread header -->
    <div class="px-4 py-2 border-b border-border bg-muted">
      <!-- Row 1: Resolve action (own full-width row so the counter below sits flush left) -->
      <div class="flex items-start gap-2">
        <!-- Resolve action (only for active threads, owner or admin/user).
             No "Resolved" badge here — resolved threads already show the green
             banner above the header, so a badge would double the information. -->
        <button
          v-if="!isResolved && canResolve"
          @click="confirmResolve"
          class="flex-shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded text-[10px] font-medium bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300 hover:bg-green-200 dark:hover:bg-green-900/50 transition-colors"
          title="Mark this thread as resolved (permanent)"
        >
          <svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/>
            <polyline points="22 4 12 14.01 9 11.01"/>
          </svg>
          Resolve
        </button>
      </div>
      <!-- Row 2: message counter + unread badge — left-aligned, flush with the topic below -->
      <div class="flex items-center gap-2 mt-1">
        <span class="text-xs text-muted-foreground">{{ thread.messageCount }} messages</span>
        <span v-if="thread.hasUnanswered" class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-primary/10 text-primary">
          unread
        </span>
      </div>
      <!-- Row 3: thread topic -->
      <div class="mt-1">
        <h4 class="text-sm font-semibold text-foreground truncate">
          {{ thread.initialMessage.substring(0, 50) }}{{ thread.initialMessage.length > 50 ? '...' : '' }}
        </h4>
      </div>
    </div>
    <!-- Divider: cleanly separates the thread header from the messages body -->
    <div class="border-t border-gray-200 dark:border-gray-700"></div>

    <!-- Messages container -->
    <div class="flex-1 overflow-y-auto p-3 flex flex-col gap-3" ref="messagesContainer">
      <div v-if="loading" class="text-center py-8 text-muted-foreground">Loading messages...</div>
      <template v-else>
        <!-- Initial message (thread starter) -->
        <div class="flex flex-col self-start max-w-[85%]">
          <div class="flex items-center gap-2 mb-1">
            <div class="w-7 h-7 rounded-full bg-primary/20 text-primary flex items-center justify-center text-xs font-semibold flex-shrink-0">
              {{ thread.initialDisplayName?.charAt(0).toUpperCase() || thread.initialUserName?.charAt(0).toUpperCase() || '?' }}
            </div>
            <span class="text-xs font-medium text-foreground">{{ thread.initialDisplayName || thread.initialUserName }}</span>
            <span class="text-[10px] text-muted-foreground uppercase">thread starter</span>
          </div>
          <div class="ml-9 rounded-lg px-3 py-2 bg-muted">
            <p class="text-sm text-foreground m-0">{{ thread.initialMessage }}</p>
          </div>
        </div>

        <!-- Thread messages via MessageBubble -->
        <MessageBubble
          v-for="msg in messages"
          :key="msg.id"
          :id="msg.id"
          :user-id="msg.userId"
          :user-name="msg.displayName || msg.userName"
          :display-name="msg.displayName || msg.userName"
          :message="msg.message"
          :created-at="msg.createdAt"
          :is-edited="msg.isEdited"
          :edited-at="msg.editedAt"
          :can-edit="canEditMessage(msg)"
          :can-delete="canDeleteMessage(msg)"
          @edit="(text) => handleEditMessage(msg.id, text)"
          @delete="() => handleDeleteMessage(msg.id)"
        />
      </template>
    </div>

    <!-- Message input for replies (hidden when thread is resolved) -->
    <MessageInput
      v-if="!isResolved"
      :loading="loading"
      @send="(text) => handleSendMessage(text)"
    />
    <div v-else class="px-4 py-3 border-t border-border bg-muted/30 text-center">
      <span class="text-xs text-muted-foreground italic">This thread is resolved — no further messages can be sent.</span>
    </div>

    <!-- Resolve confirmation. Resolving is permanent, so the warning text matters;
         the native confirm() carried it but was unstyled and could not show progress.
         `default` variant, not destructive: resolving archives the thread rather than
         deleting anything. -->
    <ConfirmDialog
      :open="showResolveConfirm"
      title="Resolve this thread?"
      message="The thread will be frozen and archived. No further messages can be sent, and this cannot be undone."
      confirm-label="Resolve thread"
      cancel-label="Cancel"
      :busy="loading"
      variant="default"
      @confirm="performResolve"
      @cancel="cancelResolve"
      @update:open="(v: boolean) => { if (!v) cancelResolve() }"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, nextTick, watch, onMounted } from 'vue'
import MessageBubble from './MessageBubble.vue'
import MessageInput from './MessageInput.vue'
import ConfirmDialog from '~/components/ui/ConfirmDialog.vue'
import { useAnnotations } from '@/composables/useAnnotations'
import { useAuth } from '@/composables/useAuth'

const props = defineProps<{
  galleryId: number
  imageId: number
  isResolved?: boolean
  /** Display name of the counterparty (gallery maintainer) — shown to guests
   *  so they know WHO they are talking to (threads always target the maintainer) */
  counterpartyName?: string
  thread: {
    id: number
    initialUserId: number
    initialUserName: string
    initialDisplayName: string
    initialMessage: string
    isEdited: boolean
    lastMessageAt: string
    messageCount: number
    hasUnanswered: boolean
    messages: Array<{
      id: number
      userId: number
      userName: string
      displayName: string
      message: string
      createdAt: string
      isEdited: boolean
      editedAt: string | null
    }>
  }
}>()

const emit = defineEmits<{
  update: []
}>()

const { user } = useAuth()
const { addMessage, editMessage, deleteMessage, resolveAnnotation, isEditable, isDeletable } = useAnnotations(
  computed(() => props.galleryId),
  computed(() => props.imageId)
)

// Can this user resolve the thread? (creator or admin/user)
const canResolve = computed(() => {
  if (!user.value) return false
  return user.value.id === props.thread.initialUserId || user.value.role === 'admin' || user.value.role === 'user'
})

// Exclude the initial message (thread starter) since it's rendered separately above.
// Identify it by content match (userId + message text) rather than blindly slicing
// index 0: messages are ordered by createdAt, but timestamps can tie (messages sent
// within the same second), in which case DB ordering is undefined and slice(1) may
// drop the wrong message — appearing as "lost" messages in the thread.
const initialMessageId = computed<number | null>(() => {
  const list = props.thread.messages || []
  if (list.length === 0) return null
  const initial = props.thread.initialMessage
  if (initial) {
    const match = list.find(
      (m) => m.userId === props.thread.initialUserId && m.message === initial
    )
    if (match) return match.id
  }
  // Fallback: oldest message (ties broken by id, which is monotonic)
  return list.reduce((oldest, m) => (Number(m.id) < Number(oldest.id) ? m : oldest), list[0]).id
})

const displayMessages = computed(() => {
  const list = props.thread.messages || []
  const id = initialMessageId.value
  if (id === null) return list
  return list.filter((m) => m.id !== id)
})

const messages = ref(displayMessages.value)
const loading = ref(false)
const messagesContainer = ref<HTMLElement | null>(null)

// Watch for prop changes to sync local messages when parent re-fetches
watch(() => props.thread.messages, () => {
  messages.value = displayMessages.value
}, { deep: true })

// DEBUG: trace what the thread component receives and renders
watch(() => props.thread, (t) => {
  if (!t) return
  console.log('[AnnotationThread] thread prop:', {
    id: t.id,
    initialMessage: t.initialMessage,
    initialUserId: t.initialUserId,
    allMessages: (t.messages || []).map((m: any) => ({ id: m.id, userId: m.userId, message: m.message })),
    displayMessages: displayMessages.value.map((m: any) => ({ id: m.id, message: m.message })),
  })
}, { immediate: true, deep: true })

// Scroll to the latest message when the thread first opens
onMounted(() => {
  nextTick(() => {
    if (messagesContainer.value) {
      messagesContainer.value.scrollTop = messagesContainer.value.scrollHeight
    }
  })
})

// Auto-scroll to bottom when messages change
watch(messages, () => {
  nextTick(() => {
    if (messagesContainer.value) {
      messagesContainer.value.scrollTop = messagesContainer.value.scrollHeight
    }
  })
}, { deep: true })

function canEditMessage(msg: any): boolean {
  // Only the message owner may edit, within the 2-minute window
  // (backend enforces the same rule — NO admin exception)
  const isOwner = user.value?.id === msg.userId
  return isOwner && isEditable({ createdAt: msg.createdAt })
}

function canDeleteMessage(msg: any): boolean {
  // Only the message owner may delete, within the 2-minute window
  // (backend enforces the same rule — NO admin exception)
  const isOwner = user.value?.id === msg.userId
  return isOwner && isDeletable({ createdAt: msg.createdAt })
}

async function handleSendMessage(text: string) {
  try {
    loading.value = true
    const newMsg = await addMessage(props.thread.id, text)
    messages.value = [...messages.value, newMsg]
    emit('update')
  } catch (err: any) {
    console.error('Failed to send message:', err)
  } finally {
    loading.value = false
  }
}

async function handleEditMessage(messageId: number, text: string) {
  try {
    loading.value = true
    const updatedMsg = await editMessage(props.thread.id, messageId, text)
    const index = messages.value.findIndex((m: any) => m.id === messageId)
    if (index !== -1) {
      // MERGE into the existing message (the edit response may omit fields
      // the local copy already has, e.g. userName/displayName — replacing
      // wholesale would strip the author name and trigger Vue prop warnings)
      messages.value[index] = { ...messages.value[index], ...updatedMsg }
    }
    emit('update')
  } catch (err: any) {
    console.error('Failed to edit message:', err)
  } finally {
    loading.value = false
  }
}

async function handleDeleteMessage(messageId: number) {
  try {
    loading.value = true
    await deleteMessage(props.thread.id, messageId)
    // Remove the message from the local view (composable already updated the
    // shared thread state; keep the local list in sync too)
    messages.value = messages.value.filter((m: any) => m.id !== messageId)
    emit('update')
  } catch (err: any) {
    console.error('Failed to delete message:', err)
  } finally {
    loading.value = false
  }
}

/**
 * Resolving a thread is permanent, so it is confirmed through the app's dialog rather
 * than the native confirm() — which cannot carry the warning text or a busy state.
 */
const showResolveConfirm = ref(false)

/** Open the confirmation dialog (previously the click resolved immediately). */
function confirmResolve() {
  showResolveConfirm.value = true
}

function cancelResolve() {
  if (loading.value) return
  showResolveConfirm.value = false
}

async function performResolve() {
  try {
    loading.value = true
    await resolveAnnotation(props.thread.id)
    showResolveConfirm.value = false
    emit('update')
  } catch (err: any) {
    console.error('Failed to resolve thread:', err)
  } finally {
    loading.value = false
  }
}
</script>
