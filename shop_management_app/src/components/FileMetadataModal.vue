<script setup lang="ts">
/**
 * FileMetadataModal
 *
 * READ-ONLY detail view for a single file: the enlarged picture plus everything
 * junctioned to it, stacked in a fixed order:
 *
 *   1. Caption
 *   2. Tags
 *   3. Description   (scrolls when the text is longer than the space left)
 *
 * WHY NOT FileDetailModal
 * That component (components/gallery/FileDetailModal.vue) is the *editor* shell for
 * the tag manager: every one of its three consumers supplies a slot with write
 * controls. This modal has no editing surface at all — it exists so an operator
 * browsing /files or /linked-files can see what data is attached to a picture
 * without leaving the page. Sharing the shell would have meant threading an
 * "editable=false" flag through a component whose entire purpose is the opposite.
 *
 * WHY NOT ImagePreviewModal
 * That one is a full-screen image viewer with prev/next navigation and no metadata
 * at all. It stays available for pure zooming; this is the layer beneath it.
 *
 * Data comes from GET /api/files/[fileId]/metadata — one request for all three
 * sections, fetched lazily when the modal opens.
 */
import { onUnmounted, ref, watch } from 'vue'
import { X, Loader2, Tag, FileText, Quote, Store, Maximize2 } from 'lucide-vue-next'

interface MetadataCaption {
  captionId: number
  caption: string
  provenance: 'manual' | 'ai'
  scope: 'gallery' | 'file'
  isMain: boolean
}

interface MetadataTag {
  id: number
  name: string
}

interface MetadataDescription {
  id: number
  description: string
  pinned: boolean
  createdAt: string | null
}

interface FileMetadata {
  fileId: string
  fileName: string
  displayNames: Array<{ displayName: string; shopName: string }>
  caption: MetadataCaption | null
  captions: MetadataCaption[]
  tags: MetadataTag[]
  descriptions: MetadataDescription[]
}

const props = defineProps<{
  /** Numeric Nextcloud file id. */
  fileId: number | string
  /** Filename from the calling page; used as the heading until the fetch lands. */
  fileName?: string
  /** Preview URL for the enlarged picture. */
  previewUrl?: string
}>()

const emit = defineEmits<{
  (e: 'close'): void
  /** Request the pure full-screen viewer for this file (no metadata). */
  (e: 'enlarge'): void
}>()

const metadata = ref<FileMetadata | null>(null)
const loading = ref(false)
const loadError = ref<string | null>(null)

async function loadMetadata() {
  loading.value = true
  loadError.value = null
  metadata.value = null
  try {
    metadata.value = await $fetch<FileMetadata>(`/api/files/${props.fileId}/metadata`)
  } catch (error: any) {
    loadError.value = error?.statusMessage || error?.message || 'Failed to load file details'
  } finally {
    loading.value = false
  }
}

// Escape closes, matching the other modals in this app. The listener lives on the
// window because the dialog is teleported to <body> and never holds focus.
function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') emit('close')
}

watch(() => props.fileId, loadMetadata, { immediate: true })
onUnmounted(() => window.removeEventListener('keydown', handleKeydown))
window.addEventListener('keydown', handleKeydown)

function onImageError(ev: Event) {
  const el = ev.currentTarget as HTMLImageElement
  if (el) el.style.display = 'none'
}

function provenanceLabel(provenance: string) {
  return provenance === 'ai' ? 'AI' : 'Manual'
}
</script>

<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50"
      @click.self="emit('close')"
    >
      <div
        class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 w-full max-w-3xl max-h-[90vh] flex flex-col shadow-xl"
      >
        <!-- Header -->
        <div class="flex items-start justify-between gap-3 p-6 pb-4 flex-shrink-0">
          <div class="min-w-0">
            <h3 class="text-lg font-semibold text-gray-900 dark:text-gray-100 truncate">
              {{ metadata?.fileName || fileName || 'File details' }}
            </h3>
            <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
              Read-only — manage tags, captions and descriptions in
              <NuxtLink
                to="/tags-and-tagging/sync"
                class="underline hover:text-gray-700 dark:hover:text-gray-300"
              >Tags & Descriptions Manager</NuxtLink>
            </p>
          </div>
          <div class="flex items-center gap-1 flex-shrink-0">
            <button
              v-if="previewUrl"
              @click="emit('enlarge')"
              class="p-1.5 rounded-md text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
              title="View full screen"
            >
              <Maximize2 class="w-4 h-4" />
            </button>
            <button
              @click="emit('close')"
              class="p-1.5 rounded-md text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
              title="Close"
            >
              <X class="w-5 h-5" />
            </button>
          </div>
        </div>

        <!-- Enlarged image -->
        <div
          v-if="previewUrl"
          class="mx-6 mb-4 rounded-lg overflow-hidden bg-gray-100 dark:bg-gray-700 flex-shrink-0"
        >
          <img
            :src="previewUrl"
            :alt="metadata?.fileName || fileName || ''"
            class="w-full h-72 object-contain"
            @error="onImageError"
          />
        </div>

        <!-- Body scrolls as a whole. The description block below ALSO caps its own
             height, so a very long description scrolls within its section rather than
             pushing the rest of the dialog out of reach. -->
        <div class="flex-1 min-h-0 overflow-y-auto px-6 pb-6">
          <!-- Loading -->
          <div v-if="loading" class="flex items-center justify-center gap-2 py-10 text-gray-500 dark:text-gray-400">
            <Loader2 class="w-5 h-5 animate-spin" />
            <span class="text-sm">Loading file details…</span>
          </div>

          <!-- Error -->
          <div
            v-else-if="loadError"
            class="p-3 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-sm text-red-700 dark:text-red-300"
          >
            {{ loadError }}
          </div>

          <template v-else-if="metadata">
            <!-- ---------- 1. CAPTION ---------- -->
            <section class="mb-5">
              <h4 class="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-2">
                <Quote class="w-3.5 h-3.5" />
                Caption
              </h4>

              <p v-if="!metadata.captions.length" class="text-sm text-gray-400 dark:text-gray-500 italic">
                No caption for this file yet.
              </p>
              <div v-else class="space-y-2">
                <div
                  v-for="cap in metadata.captions"
                  :key="`${cap.captionId}-${cap.scope}`"
                  class="p-3 rounded-lg bg-gray-50 dark:bg-gray-700/60 border border-gray-200 dark:border-gray-600"
                  :class="cap.isMain ? 'ring-1 ring-blue-300 dark:ring-blue-700' : ''"
                >
                  <div class="flex items-center gap-1.5 mb-1">
                    <span
                      :class="cap.provenance === 'ai'
                        ? 'bg-teal-100 dark:bg-teal-900/40 text-teal-700 dark:text-teal-300'
                        : 'bg-gray-200 dark:bg-gray-600 text-gray-700 dark:text-gray-300'"
                      class="px-1.5 py-0.5 rounded text-[10px] font-medium uppercase tracking-wide"
                      :title="cap.provenance === 'ai' ? 'AI-generated caption' : 'Hand-written caption'"
                    >
                      {{ provenanceLabel(cap.provenance) }}
                    </span>
                    <span
                      v-if="cap.isMain"
                      class="px-1.5 py-0.5 rounded text-[10px] font-medium uppercase tracking-wide bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300"
                      title="Shown as the main caption in the gallery views"
                    >
                      Main
                    </span>
                    <span
                      class="px-1.5 py-0.5 rounded text-[10px] font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400 bg-gray-100 dark:bg-gray-700"
                      :title="cap.scope === 'file'
                        ? 'Applies to the file everywhere'
                        : 'Applies to this file inside one gallery'"
                    >
                      {{ cap.scope === 'file' ? 'File' : 'Gallery' }}
                    </span>
                  </div>
                  <p class="text-sm text-gray-800 dark:text-gray-200">{{ cap.caption }}</p>
                </div>
              </div>

              <!-- Shop display names are deliberately a separate concept, never captions -->
              <div v-if="metadata.displayNames.length" class="mt-3">
                <p class="flex items-center gap-1.5 text-[11px] font-medium text-gray-500 dark:text-gray-400 mb-1.5">
                  <Store class="w-3.5 h-3.5" />
                  Shop display names
                  <span class="font-normal text-gray-400 dark:text-gray-500">(not captions)</span>
                </p>
                <div class="flex flex-wrap gap-1.5">
                  <span
                    v-for="dn in metadata.displayNames"
                    :key="`${dn.shopName}-${dn.displayName}`"
                    class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 border border-blue-100 dark:border-blue-800"
                    :title="dn.shopName"
                  >
                    {{ dn.displayName }}
                    <span class="text-[10px] text-blue-400 dark:text-blue-500">{{ dn.shopName }}</span>
                  </span>
                </div>
              </div>
            </section>

            <!-- ---------- 2. TAGS ---------- -->
            <section class="mb-5">
              <h4 class="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-2">
                <Tag class="w-3.5 h-3.5" />
                Tags
                <span v-if="metadata.tags.length" class="font-normal text-gray-400">({{ metadata.tags.length }})</span>
              </h4>

              <p v-if="!metadata.tags.length" class="text-sm text-gray-400 dark:text-gray-500 italic">
                No tags on this file yet.
              </p>
              <div v-else class="flex flex-wrap gap-1.5">
                <span
                  v-for="tag in metadata.tags"
                  :key="tag.id"
                  class="px-2 py-0.5 rounded-full text-xs bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300"
                >
                  {{ tag.name }}
                </span>
              </div>
            </section>

            <!-- ---------- 3. DESCRIPTION (scrolls when long) ---------- -->
            <section>
              <h4 class="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-2">
                <FileText class="w-3.5 h-3.5" />
                Description
                <span v-if="metadata.descriptions.length" class="font-normal text-gray-400">({{ metadata.descriptions.length }})</span>
              </h4>

              <p v-if="!metadata.descriptions.length" class="text-sm text-gray-400 dark:text-gray-500 italic">
                No description for this file yet.
              </p>
              <!-- Capped height + overflow: a long description scrolls here instead of
                   pushing the whole dialog out of the viewport. -->
              <div v-else class="max-h-48 overflow-y-auto space-y-2 pr-1">
                <div
                  v-for="desc in metadata.descriptions"
                  :key="desc.id"
                  class="p-3 rounded-lg bg-gray-50 dark:bg-gray-700/60 border border-gray-200 dark:border-gray-600"
                >
                  <div v-if="desc.pinned" class="flex items-center gap-1 mb-1">
                    <span class="px-1.5 py-0.5 rounded text-[10px] font-medium uppercase tracking-wide bg-yellow-100 dark:bg-yellow-900/30 text-yellow-700 dark:text-yellow-300">
                      Pinned
                    </span>
                  </div>
                  <p class="text-sm text-gray-800 dark:text-gray-200 whitespace-pre-line">{{ desc.description }}</p>
                </div>
              </div>
            </section>
          </template>
        </div>
      </div>
    </div>
  </Teleport>
</template>