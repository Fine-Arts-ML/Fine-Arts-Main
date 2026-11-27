<!-- MessageBubble.vue - Individual message bubble in annotation chat -->
<template>
  <div :class="['message-bubble', { 'is-owner': isOwner, 'is-edited': isEdited }]">
    <div class="message-header">
      <div class="user-info">
        <div class="user-avatar">
          {{ userInitial }}
        </div>
        <div class="user-details">
          <span class="user-name">{{ userName }}</span>
          <span class="user-role" v-if="userRole">{{ userRole }}</span>
        </div>
      </div>
      <div class="message-meta">
        <span class="message-time">{{ formattedTime }}</span>
        <span v-if="isEdited" class="edited-badge">edited</span>
        <div v-if="showActions" class="message-actions">
          <button v-if="canEdit" @click="startEdit" class="action-btn edit-btn" title="Edit">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
              <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
            </svg>
          </button>
          <button v-if="canDelete" @click="$emit('delete')" class="action-btn delete-btn" title="Delete">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <polyline points="3 6 5 6 21 6"/>
              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
            </svg>
          </button>
        </div>
      </div>
    </div>
    <div class="message-content">
      <div v-if="isEditing" class="edit-mode">
        <textarea v-model="editText" ref="editTextarea" class="edit-textarea" rows="2"></textarea>
        <div class="edit-actions">
          <button @click="saveEdit" class="save-btn" :disabled="!editText.trim()">Save</button>
          <button @click="cancelEdit" class="cancel-btn">Cancel</button>
        </div>
      </div>
      <p v-else class="message-text">{{ message }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { useAuth } from '@/composables/useAuth'

const props = defineProps<{
  id: number
  userId: number
  userName: string
  displayName: string
  message: string
  createdAt: string
  isEdited?: boolean
  editedAt?: string | null
  userRole?: string
  canEdit?: boolean
  canDelete?: boolean
}>()

const emit = defineEmits<{
  edit: [message: string]
  delete: []
}>()

const { user } = useAuth()
const isEditing = ref(false)
const editText = ref(props.message)
const editTextarea = ref<HTMLTextAreaElement | null>(null)

const isOwner = computed(() => user.value?.id === props.userId)
const isEdited = computed(() => !!props.isEdited || !!props.editedAt)
const formattedTime = computed(() => {
  const date = new Date(props.createdAt)
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
})
const userInitial = computed(() => props.displayName?.charAt(0).toUpperCase() || props.userName?.charAt(0).toUpperCase() || '?')
const showActions = computed(() => props.canEdit || props.canDelete)

function startEdit() {
  editText.value = props.message
  isEditing.value = true
  nextTick(() => {
    editTextarea.value?.focus()
  })
}

function saveEdit() {
  if (editText.value.trim()) {
    emit('edit', editText.value.trim())
  }
}

function cancelEdit() {
  isEditing.value = false
}
</script>

<style scoped>
.message-bubble {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 12px;
  max-width: 85%;
}

.message-bubble.is-owner {
  align-self: flex-end;
}

.message-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

.user-info {
  display: flex;
  align-items: center;
  gap: 6px;
}

.user-avatar {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: var(--color-primary, #4a90d9);
  color: white;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 600;
  flex-shrink: 0;
}

.user-details {
  display: flex;
  flex-direction: column;
}

.user-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-color, #333);
}

.user-role {
  font-size: 10px;
  color: var(--text-muted, #888);
  text-transform: uppercase;
}

.message-meta {
  display: flex;
  align-items: center;
  gap: 6px;
}

.message-time {
  font-size: 11px;
  color: var(--text-muted, #888);
}

.edited-badge {
  font-size: 10px;
  color: var(--text-muted, #888);
  font-style: italic;
}

.message-actions {
  display: flex;
  gap: 2px;
}

.action-btn {
  background: none;
  border: none;
  cursor: pointer;
  padding: 2px;
  color: var(--text-muted, #888);
  border-radius: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.action-btn:hover {
  background: var(--bg-hover, #f0f0f0);
}

.message-content {
  padding: 8px 12px;
  border-radius: 12px;
  background: var(--bg-message, #f5f5f5);
}

.is-owner .message-content {
  background: var(--color-primary-light, #e8f1fb);
}

.message-text {
  margin: 0;
  font-size: 14px;
  line-height: 1.4;
  color: var(--text-color, #333);
  word-wrap: break-word;
}

.edit-mode {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.edit-textarea {
  width: 100%;
  border: 1px solid var(--border-color, #ddd);
  border-radius: 6px;
  padding: 8px;
  font-size: 14px;
  font-family: inherit;
  resize: vertical;
}

.edit-actions {
  display: flex;
  gap: 8px;
}

.save-btn, .cancel-btn {
  padding: 4px 12px;
  border-radius: 6px;
  border: 1px solid var(--border-color, #ddd);
  cursor: pointer;
  font-size: 12px;
}

.save-btn {
  background: var(--color-primary, #4a90d9);
  color: white;
  border-color: var(--color-primary, #4a90d9);
}

.save-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.cancel-btn {
  background: white;
  color: var(--text-color, #333);
}
</style>
