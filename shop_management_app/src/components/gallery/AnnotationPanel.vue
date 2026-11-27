<!-- AnnotationPanel.vue - Right sidebar panel for annotation chat -->
<template>
  <div v-if="isOpen" class="annotation-panel-overlay" @click.self="$emit('close')">
    <div class="annotation-panel">
      <div class="panel-header">
        <h3 class="panel-title">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
          </svg>
          Annotations
        </h3>
        <div class="panel-header-right">
          <span class="image-label">{{ fileName }}</span>
          <button class="close-btn" @click="$emit('close')">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <line x1="18" y1="6" x2="6" y2="18"/>
              <line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>
      </div>

      <div class="panel-content">
        <!-- Loading state -->
        <div v-if="loading" class="loading-state">Loading annotations...</div>

        <!-- Empty state -->
        <div v-else-if="!annotations.length" class="empty-state">
          <p>No annotations yet for this image.</p>
          <form @submit.prevent="handleCreateAnnotation" class="new-annotation-form">
            <textarea
              v-model="newMessage"
              class="annotation-input"
              placeholder="Write your first message to start a discussion..."
              rows="4"
            ></textarea>
            <button type="submit" class="create-btn" :disabled="!newMessage.trim() || loading">
              Start Discussion
            </button>
          </form>
        </div>

        <!-- Annotation threads list -->
        <div v-else class="threads-list">
          <AnnotationThread
            v-for="thread in annotations"
            :key="thread.id"
            :gallery-id="galleryId"
            :image-id="imageId"
            :thread="thread"
            @update="fetchAnnotations"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import AnnotationThread from './AnnotationThread.vue'
import { useAnnotations } from '@/composables/useAnnotations'

const props = defineProps<{
  galleryId: number
  imageId: number
  fileName?: string
  isOpen: boolean
}>()

const emit = defineEmits<{
  close: []
}>()

const { annotations, loading, fetchAnnotations, createAnnotation, error } = useAnnotations(
  computed(() => props.galleryId),
  computed(() => props.imageId)
)

const newMessage = ref('')

// Fetch annotations when panel opens
watch(() => props.isOpen, (isOpen) => {
  if (isOpen) {
    fetchAnnotations()
  }
})

async function handleCreateAnnotation() {
  if (!newMessage.value.trim()) return
  
  try {
    await createAnnotation(newMessage.value.trim())
    newMessage.value = ''
  } catch (err: any) {
    console.error('Failed to create annotation:', err)
  }
}
</script>

<style scoped>
.annotation-panel-overlay {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  background: rgba(0, 0, 0, 0.3);
  z-index: 1000;
  display: flex;
  justify-content: flex-end;
}

.annotation-panel {
  width: 400px;
  max-width: 100%;
  height: 100%;
  background: var(--bg-panel, #fff);
  display: flex;
  flex-direction: column;
  box-shadow: -2px 0 8px rgba(0, 0, 0, 0.1);
}

.panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px;
  border-bottom: 1px solid var(--border-color, #eee);
  background: var(--bg-header, #f8f9fa);
}

.panel-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--text-color, #333);
}

.panel-header-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.image-label {
  font-size: 12px;
  color: var(--text-muted, #888);
  max-width: 200px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.close-btn {
  background: none;
  border: none;
  cursor: pointer;
  padding: 4px;
  color: var(--text-muted, #888);
  border-radius: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.close-btn:hover {
  background: var(--bg-hover, #f0f0f0);
  color: var(--text-color, #333);
}

.panel-content {
  flex: 1;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
}

.loading-state, .empty-state {
  text-align: center;
  padding: 40px 20px;
  color: var(--text-muted, #888);
}

.empty-state p {
  margin-bottom: 16px;
}

.new-annotation-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.annotation-input {
  width: 100%;
  border: 1px solid var(--border-color, #ddd);
  border-radius: 8px;
  padding: 12px;
  font-size: 14px;
  font-family: inherit;
  resize: vertical;
}

.annotation-input:focus {
  outline: none;
  border-color: var(--color-primary, #4a90d9);
  box-shadow: 0 0 0 2px rgba(74, 144, 217, 0.2);
}

.create-btn {
  padding: 10px 16px;
  background: var(--color-primary, #4a90d9);
  color: white;
  border: none;
  border-radius: 8px;
  cursor: pointer;
  font-weight: 500;
  transition: background 0.2s ease;
}

.create-btn:hover:not(:disabled) {
  background: var(--color-primary-dark, #357abd);
}

.create-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.threads-list {
  display: flex;
  flex-direction: column;
}
</style>
