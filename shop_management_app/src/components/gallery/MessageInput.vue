<!-- MessageInput.vue - Message input field for annotation chat -->
<template>
  <div class="message-input-wrapper">
    <form @submit.prevent="handleSubmit" class="message-input-form">
      <textarea
        v-model="messageText"
        ref="inputRef"
        class="message-input"
        placeholder="Type a message..."
        rows="2"
        @keydown.enter.exact.prevent="!loading ? sendMessage() : null"
        @keydown.shift.enter.prevent="insertNewLine"
      ></textarea>
      <button
        type="submit"
        class="send-button"
        :disabled="loading || !messageText.trim()"
        title="Send message"
      >
        <svg v-if="!loading" width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
          <path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/>
        </svg>
        <svg v-else width="16" height="16" viewBox="0 0 24 24" class="spinner">
          <circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3" fill="none" stroke-dasharray="31.4 31.4"/>
        </svg>
      </button>
    </form>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'

const props = defineProps<{
  loading?: boolean
}>()

const emit = defineEmits<{
  send: [message: string]
}>()

const messageText = ref('')
const inputRef = ref<HTMLTextAreaElement | null>(null)

function insertNewLine(event: KeyboardEvent) {
  event.preventDefault()
  const textarea = event.target as HTMLTextAreaElement
  const start = textarea.selectionStart
  const end = textarea.selectionEnd
  messageText.value = messageText.value.substring(0, start) + '\n' + messageText.value.substring(end)
  textarea.selectionStart = textarea.selectionEnd = start + 1
}

function handleSubmit() {
  if (messageText.value.trim()) {
    sendMessage()
  }
}

function sendMessage() {
  const text = messageText.value.trim()
  if (text) {
    emit('send', text)
    messageText.value = ''
  }
}
</script>

<style scoped>
.message-input-wrapper {
  padding: 12px;
  background: var(--bg-input, #fafafa);
  border-top: 1px solid var(--border-color, #eee);
}

.message-input-form {
  display: flex;
  gap: 8px;
  align-items: flex-end;
}

.message-input {
  flex: 1;
  border: 1px solid var(--border-color, #ddd);
  border-radius: 8px;
  padding: 8px 12px;
  font-size: 14px;
  font-family: inherit;
  resize: none;
  min-height: 40px;
  max-height: 120px;
  line-height: 1.4;
}

.message-input:focus {
  outline: none;
  border-color: var(--color-primary, #4a90d9);
  box-shadow: 0 0 0 2px rgba(74, 144, 217, 0.2);
}

.send-button {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  border: none;
  background: var(--color-primary, #4a90d9);
  color: white;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: background 0.2s ease;
}

.send-button:hover:not(:disabled) {
  background: var(--color-primary-dark, #357abd);
}

.send-button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.spinner {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
</style>
