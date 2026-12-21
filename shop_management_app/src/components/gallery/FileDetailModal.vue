<script setup lang="ts">
/**
 * FileDetailModal
 *
 * Shared "enlarged image + editable metadata" modal used by the Tags, Captions and
 * Descriptions tabs of the tag manager.
 *
 * WHY A COMPONENT
 * The Descriptions tab originally had this markup inline in sync.vue. Reproducing it
 * twice more (tags, captions) would have tripled a block of near-identical template —
 * the exact kind of duplication that has already caused missing buttons and divergent
 * filters elsewhere in this page. The shell lives here once; each tab supplies only
 * its own content through the `meta` / `editor` slots.
 *
 * The shell owns: backdrop, close-on-backdrop-click, header, the enlarged image and
 * the full-screen escape hatch. Everything tab-specific is injected.
 */
import { X, ZoomIn, Loader2 } from 'lucide-vue-next'

export interface FileDetailModalFile {
  file_id: string
  file_name: string
  preview_url: string
}

const props = defineProps<{
  /** The file being shown. The parent gates rendering with v-if. */
  file: FileDetailModalFile
  /** Heading shown next to the close button. */
  title?: string
  /** Busy flag for the close/overlay affordances. */
  busy?: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
  /** Request the full-screen preview for this file. */
  (e: 'enlarge'): void
}>()

function onImageError(ev: Event) {
  const el = ev.currentTarget as HTMLImageElement
  if (el) el.style.display = 'none'
}
</script>

<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50"
      @click.self="emit('close')"
    >
      <div class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 w-full max-w-3xl max-h-[90vh] overflow-y-auto">
        <div class="p-6">
          <!-- Header -->
          <div class="flex items-center justify-between mb-4">
            <h3 class="text-lg font-semibold text-gray-900 dark:text-gray-100 truncate">
              {{ title || file.file_name }}
            </h3>
            <button
              @click="emit('close')"
              :disabled="busy"
              class="p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 disabled:opacity-50"
              title="Close"
            >
              <X class="w-5 h-5" />
            </button>
          </div>

          <!-- Enlarged image, with a full-screen escape hatch -->
          <div class="mb-4 rounded-lg overflow-hidden bg-gray-100 dark:bg-gray-700 relative group">
            <img
              :src="file.preview_url"
              :alt="file.file_name"
              class="w-full h-80 object-cover"
              @error="onImageError"
            />
            <button
              @click="emit('enlarge')"
              class="absolute bottom-3 right-3 p-2 rounded-md bg-black/60 text-white opacity-0 group-hover:opacity-100 transition-opacity hover:bg-black/80 flex items-center gap-2"
              title="View full screen"
            >
              <ZoomIn class="w-4 h-4" />
              <span class="text-sm">Enlarge</span>
            </button>
          </div>

          <!-- Tab-specific content -->
          <slot />

          <!-- Tab-specific editor -->
          <slot name="editor" />
        </div>
      </div>
    </div>
  </Teleport>
</template>