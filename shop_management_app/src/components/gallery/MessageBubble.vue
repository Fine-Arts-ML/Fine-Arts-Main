<!-- MessageBubble.vue - Individual message bubble in annotation chat -->
<template>
  <div :class="['flex flex-col gap-1 max-w-[85%] w-fit', { 'self-end': isOwner, 'self-start': !isOwner }]">
    <!-- Message header -->
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-1.5">
        <div class="w-6 h-6 rounded-full bg-primary/20 text-primary flex items-center justify-center text-[10px] font-semibold flex-shrink-0">
          {{ userInitial }}
        </div>
        <span class="text-xs font-medium text-foreground">{{ userName }}</span>
      </div>
      <div class="flex items-center gap-1.5">
        <span class="text-[10px] text-muted-foreground">{{ formattedTime }}</span>
        <span v-if="isEdited" class="text-[10px] text-muted-foreground italic">edited</span>
        <div v-if="showActions" class="flex gap-0.5">
          <button v-if="canEdit" @click="startEdit" class="p-0.5 rounded hover:bg-muted text-muted-foreground transition-colors" title="Edit">
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
              <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
            </svg>
          </button>
          <button v-if="canDelete" @click="$emit('delete')" class="p-0.5 rounded hover:bg-muted text-muted-foreground transition-colors" title="Delete">
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <polyline points="3 6 5 6 21 6"/>
              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
            </svg>
          </button>
        </div>
      </div>
    </div>

    <!-- Message content -->
    <div :class="['rounded-lg px-3 py-2 w-fit', isOwner ? 'bg-primary text-primary-foreground self-end' : 'bg-muted text-foreground self-start']">
      <!-- Edit mode -->
      <div v-if="isEditing" class="flex flex-col gap-2">
        <textarea v-model="editText" ref="editTextarea" class="w-full rounded-md border border-input bg-background text-foreground px-2 py-1 text-sm resize-y focus:outline-none focus:ring-1 focus:ring-ring" rows="2"></textarea>
        <div class="flex gap-2">
          <button @click="saveEdit" :disabled="!editText.trim()" class="px-2 py-1 rounded-md bg-primary text-primary-foreground text-xs font-medium disabled:opacity-50 disabled:cursor-not-allowed hover:bg-primary/90 transition-colors">Save</button>
          <button @click="cancelEdit" class="px-2 py-1 rounded-md bg-secondary text-secondary-foreground text-xs font-medium hover:bg-secondary/80 transition-colors">Cancel</button>
        </div>
      </div>
      <!-- Message text -->
      <p v-else class="text-sm leading-relaxed m-0 break-words">{{ message }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, nextTick } from 'vue'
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
