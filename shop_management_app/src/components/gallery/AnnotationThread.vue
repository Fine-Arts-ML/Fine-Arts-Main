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

const { addMessage, editMessage, isEditable } = useAnnotations(
  computed(() => props.galleryId),
  computed(() => props.imageId)
)

// Exclude the initial message (thread starter) since it's rendered separately above
const displayMessages = computed(() => props.thread.messages.slice(1))

const messages = ref(displayMessages.value)
const loading = ref(false)
const messagesContainer = ref<HTMLElement | null>(null)

// Watch for prop changes to sync local messages when parent re-fetches
watch(() => props.thread.messages, (newMessages) => {
  messages.value = newMessages.slice(1)
}, { deep: true })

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
  return isEditable({ createdAt: msg.createdAt })
}

function canDeleteMessage(msg: any): boolean {
  return true // Admin can delete any, owner can delete own (handled by backend)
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
      messages.value[index] = updatedMsg
    }
    emit('update')
  } catch (err: any) {
    console.error('Failed to edit message:', err)
  } finally {
    loading.value = false
  }
}

async function handleDeleteMessage(messageId: number) {
  // Message deletion would need a separate endpoint
  // For now, just log it - backend DELETE endpoint would be added
  console.log('Delete message:', messageId)
}
</script>
