<!-- AnnotationThread.vue - Individual annotation thread with messages -->
<template>
  <div class="annotation-thread">
    <div class="thread-header">
      <h4 class="thread-title">{{ thread.initialMessage.substring(0, 50) }}{{ thread.initialMessage.length > 50 ? '...' : '' }}</h4>
      <div class="thread-meta">
        <span class="thread-info">{{ thread.messageCount }} messages</span>
        <span v-if="thread.hasUnanswered" class="unread-badge">unread</span>
      </div>
    </div>
    
    <div class="messages-container" ref="messagesContainer">
      <div v-if="loading" class="loading-state">Loading messages...</div>
      <template v-else>
        <!-- Initial message creates the thread -->
        <div class="message-bubble is-owner" :class="{ 'is-initial': true }">
          <div class="message-header">
            <div class="user-info">
              <div class="user-avatar">{{ thread.initialDisplayName?.charAt(0).toUpperCase() || thread.initialUserName?.charAt(0).toUpperCase() || '?' }}</div>
              <div class="user-details">
                <span class="user-name">{{ thread.initialDisplayName || thread.initialUserName }}</span>
                <span class="user-role">thread starter</span>
              </div>
            </div>
            <span class="message-time">{{ formatTime(thread.createdAt) }}</span>
          </div>
          <div class="message-content">
            <p class="message-text">{{ thread.initialMessage }}</p>
            <span v-if="thread.isEdited" class="edited-badge">edited</span>
          </div>
        </div>

        <!-- Thread messages -->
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
import { ref, computed, nextTick, watch } from 'vue'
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

const messages = ref(props.thread.messages)
const loading = ref(false)
const messagesContainer = ref<HTMLElement | null>(null)

// Auto-scroll to bottom when messages change
watch(messages, () => {
  nextTick(() => {
    if (messagesContainer.value) {
      messagesContainer.value.scrollTop = messagesContainer.value.scrollHeight
    }
  })
}, { deep: true })

function formatTime(dateStr: string): string {
  return new Date(dateStr).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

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

<style scoped>
.annotation-thread {
  display: flex;
  flex-direction: column;
  height: 100%;
}

.thread-header {
  padding: 12px;
  border-bottom: 1px solid var(--border-color, #eee);
  background: var(--bg-header, #f8f9fa);
}

.thread-title {
  margin: 0 0 4px;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-color, #333);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.thread-meta {
  display: flex;
  align-items: center;
  gap: 8px;
}

.thread-info {
  font-size: 12px;
  color: var(--text-muted, #888);
}

.unread-badge {
  font-size: 10px;
  padding: 2px 6px;
  background: var(--color-primary, #4a90d9);
  color: white;
  border-radius: 10px;
  font-weight: 500;
}

.messages-container {
  flex: 1;
  overflow-y: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
}

.loading-state {
  text-align: center;
  color: var(--text-muted, #888);
  padding: 20px;
}

.message-bubble.is-initial {
  background: var(--bg-initial, #e8f4fd);
  border-radius: 12px;
  padding: 12px;
  margin-bottom: 16px;
}

.edited-badge {
  font-size: 10px;
  color: var(--text-muted, #888);
  font-style: italic;
}
</style>
