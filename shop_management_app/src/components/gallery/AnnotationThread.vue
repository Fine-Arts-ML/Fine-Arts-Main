<!-- AnnotationThread.vue - Individual annotation thread with messages -->
<template>
  <div class="annotation-thread flex flex-col h-full">
    <!-- Thread header -->
    <div class="px-4 py-3 border-b border-border bg-muted">
      <h4 class="text-sm font-semibold text-foreground truncate">
        {{ thread.initialMessage.substring(0, 50) }}{{ thread.initialMessage.length > 50 ? '...' : '' }}
      </h4>
      <div class="flex items-center gap-2 mt-1">
        <span class="text-xs text-muted-foreground">{{ thread.messageCount }} messages</span>
        <span v-if="thread.hasUnanswered" class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-primary/10 text-primary">
          unread
        </span>
      </div>
    </div>
    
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

    <!-- Message input for replies -->
    <MessageInput
      :loading="loading"
      @send="(text) => handleSendMessage(text)"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, nextTick, watch, onMounted } from 'vue'
import MessageBubble from './MessageBubble.vue'
import MessageInput from './MessageInput.vue'
import { useAnnotations } from '@/composables/useAnnotations'
import { useAuth } from '@/composables/useAuth'

const props = defineProps<{
  galleryId: number
  imageId: number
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
const { addMessage, editMessage, deleteMessage, isEditable, isDeletable } = useAnnotations(
  computed(() => props.galleryId),
  computed(() => props.imageId)
)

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
</script>
