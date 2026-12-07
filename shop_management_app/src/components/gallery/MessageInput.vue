<!-- MessageInput.vue - Message input field for annotation chat -->
<template>
  <div class="p-3 border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800">
    <form @submit.prevent="handleSubmit" class="flex gap-2 items-end">
      <textarea
        v-model="messageText"
        ref="inputRef"
        class="flex-1 rounded-lg border border-input dark:bg-gray-900 text-foreground px-3 py-2 text-sm resize-none min-h-[40px] max-h-[120px] leading-relaxed focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-1 placeholder:text-muted-foreground"
        placeholder="Type a message..."
        rows="2"
        @keydown.enter.exact.prevent="!loading ? sendMessage() : null"
        @keydown.shift.enter.prevent="insertNewLine"
      ></textarea>
      <button
        type="submit"
        class="w-9 h-9 rounded-full bg-primary text-primary-foreground flex items-center justify-center flex-shrink-0 hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        :disabled="loading || !messageText.trim()"
        title="Send message"
      >
        <svg v-if="!loading" width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
          <path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/>
        </svg>
        <svg v-else width="16" height="16" viewBox="0 0 24 24" class="animate-spin">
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
