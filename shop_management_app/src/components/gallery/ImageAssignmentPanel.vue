<script setup lang="ts">
import { ref, reactive, computed, watch, onMounted, onUnmounted, nextTick } from 'vue'
import { useRagSearch } from '~/composables/useRagSearch'
import {
  Search, X, Plus, Image as ImageIcon, Loader2, Pencil,
  ChevronRight, Folder, FolderOpen,
  ArrowUp, ArrowDown, ArrowLeftRight,
  LayoutGrid, Type, Sparkles,
} from 'lucide-vue-next'
import FileCoverageIndicator from '../FileCoverageIndicator.vue'
import {
  COVERAGE_COLOR_VARS,
  COVERAGE_LABELS,
  COVERAGE_SEGMENT_ORDER,
  COVERAGE_SHORT_LABELS,
} from '~/lib/pipeline-colors'
import Button from '../ui/Button.vue'
import Input from '../ui/Input.vue'
import ImagePreviewModal from '../ImagePreviewModal.vue'
import PanelResizer from '../PanelResizer.vue'
import FileBrowserTree, { type AccessibleFolder, type CoverageFilters, type CoverageFilterState } from '../FileBrowserTree.vue'
import CaptionSelectorPanel from './CaptionSelectorPanel.vue'
import type { FileCoverage } from '~/lib/pipeline-colors'
import { useImagePreview } from '~/composables/useImagePreview'
import { useGalleryLayout } from '~/composables/useGalleryLayout'
import type { GalleryImage, GalleryImageCaption } from '~/composables/useGalleries'

interface Props {
  galleryId: number
  galleryName: string
  currentImages: GalleryImage[]
}

const props = defineProps<Props>()
const emit = defineEmits<{
  'update:images': [images: GalleryImage[]]
  'close': []
}>()

const { state: previewState, open: openPreview, close: closePreview } = useImagePreview()

// Caption Selector Panel state
const showCaptionSelector = ref(false)
const selectedCaptionImage = ref<{
  imageId: number
  fileId: number
  fileName: string
  captions: GalleryImageCaption[]
} | null>(null)

function openCaptionSelector(image: GalleryImage) {
  selectedCaptionImage.value = {
    imageId: image.id,
    fileId: image.fileId,
    fileName: image.fileName || `File ${image.fileId}`,
    captions: image.captions || [],
  }
  showCaptionSelector.value = true
}

function handleCaptionsUpdate(captions: GalleryImageCaption[]) {
  if (!selectedCaptionImage.value) return
  const img = galleryImages.value.find((i: any) => i.id === selectedCaptionImage.value!.imageId)
  if (img) {
    img.captions = captions
  }
}

// View mode: 'tree' or 'cards'
const viewMode = ref<'tree' | 'cards'>('tree')

/**
 * Width of the left (file browser) panel, in pixels.
 */
const LEFT_PANEL_WIDTH_KEY = 'assignImages.leftPanelWidth'
const DEFAULT_LEFT_PANEL_WIDTH = 384
const leftPanelWidth = ref<number>(DEFAULT_LEFT_PANEL_WIDTH)

onMounted(() => {
  try {
    const stored = Number(localStorage.getItem(LEFT_PANEL_WIDTH_KEY))
    if (Number.isFinite(stored) && stored >= 260) leftPanelWidth.value = stored
  } catch {
    // Storage can be unavailable (private mode); the default layout still works.
  }
})

watch(leftPanelWidth, (width) => {
  try {
    localStorage.setItem(LEFT_PANEL_WIDTH_KEY, String(Math.round(width)))
  } catch {
    // Ignore: a failed persist must not break the drag.
  }
})

// Column layout control for card view (1-6 columns)
const { columns: columnCount, setColumns: setColumnCount } = useGalleryLayout(4)

// Handle slider input
function handleColumnInputChange(event: Event) {
  const target = event.target as HTMLInputElement
  setColumnCount(parseInt(target.value, 10))
}

// Search
const searchQuery = ref('')
const searchMode = ref<'name' | 'nlp'>('name')

// Tree view - selected file IDs from FileBrowserTree (numeric IDs from oc_filecache.fileid)
const treeSelectedFileIds = ref<Set<number>>(new Set())

// Card view state
const cardSelectedFiles = ref<Set<number>>(new Set())
interface CardImage {
  fileId: number
  fileName: string
  previewUrl?: string
  coverage?: FileCoverage
}

const cardImages = ref<CardImage[]>([])
const cardLoading = ref(false)
const cardHasMore = ref(true)
const cardOffset = ref(0)
const CARD_LIMIT = 48
const cardTotal = ref<number | null>(null)

/** Coverage pills for the card view. */
const cardCoverageFilters = ref<CoverageFilters>({ tags: 'off', caption: 'off', description: 'off' })

/**
 * Which card previews have finished loading.
 *
 * Drives the placeholder tile: while a preview is in flight — and permanently for
 * one that 404s or renders slowly — the card shows a muted icon rather than an
 * empty hole, so the grid stays legible instead of appearing to break while the
 * previews stream in behind it.
 */
const loadedPreviews = reactive<Record<number, boolean>>({})

function markPreviewLoaded(fileId: number, ok: boolean) {
  loadedPreviews[fileId] = ok
}

/** off → has → lacks → off, matching the tree's cycle. */
function cycleCardCoverageFilter(pipeline: 'tags' | 'caption' | 'description') {
  const order: readonly CoverageFilterState[] = ['off', 'has', 'lacks'] as const
  const index = order.indexOf(cardCoverageFilters.value[pipeline])
  const next: CoverageFilterState = order[(index + 1) % order.length] ?? 'off'
  cardCoverageFilters.value[pipeline] = next
}

const activeCardCoverageCount = computed(
  () => Object.values(cardCoverageFilters.value).filter(s => s !== 'off').length
)

function clearCardCoverageFilters() {
  cardCoverageFilters.value = { tags: 'off', caption: 'off', description: 'off' }
}

/**
 * The three pills, in pipeline order, each underlined with the same three segments
 * a card and a tree row carry. Built from the shared table so the encoding cannot
 * drift from the indicator it is explaining.
 */
const coveragePills = computed(() =>
  COVERAGE_SEGMENT_ORDER.map(pipeline => {
    const state = cardCoverageFilters.value[pipeline]
    return {
      pipeline,
      label: COVERAGE_SHORT_LABELS[pipeline],
      fullName: COVERAGE_LABELS[pipeline],
      color: COVERAGE_COLOR_VARS[pipeline],
      state,
      segments: COVERAGE_SEGMENT_ORDER.map(key => ({
        key,
        color: COVERAGE_COLOR_VARS[key],
        emphasis: key === pipeline ? 1 : 0.3,
      })),
    }
  })
)

/**
 * Debounce timer for the search box.
 */
let searchDebounceTimer: ReturnType<typeof setTimeout> | null = null

/**
 * Aborts an in-flight card search.
 */
let cardSearchController: AbortController | null = null

// Right panel (gallery images) state
const galleryImages = ref([...props.currentImages])
const captionEdits = ref<Record<number, string>>({})

// Drag state
const draggedFileId = ref<number | null>(null)

// Computed
const selectedCount = computed(() => {
  if (viewMode.value === 'tree') {
    return treeSelectedFileIds.value.size
  }
  return cardSelectedFiles.value.size
})

// Dragged file ID for adding to gallery (from tree or card)
const draggedTreeFileId = ref<string | null>(null)
const draggedCardFileId = ref<number | null>(null)

function getPreviewUrl(fileId: number, size: number = 32): string {
  return `/api/files/preview-proxy/${fileId}?size=${size}`
}

// Tree view handler - called when selection changes in FileBrowserTree (receives numeric file IDs)
function handleTreeSelectionChange(fileIds: Set<number>) {
  treeSelectedFileIds.value = new Set(fileIds)
  console.log('[ImageAssignmentPanel] handleTreeSelectionChange - received file IDs:', Array.from(fileIds))
}

// Card view functions - load images from API

/**
 * Coverage for the cards currently loaded.
 *
 * The card view is PAGINATED, so it cannot use the tree's full-set coverage — it
 * asks for one page's ids instead. Keyed by fileId as a string, which is how JSON
 * object keys arrive regardless of the numeric type sent.
 */
const cardCoverage = ref<Record<string, FileCoverage>>({})

async function loadCardImages(append: boolean = false) {
  if (cardLoading.value) return

  cardLoading.value = true

  // A fresh controller per request; the previous one is abandoned.
  cardSearchController?.abort()
  const controller = new AbortController()
  cardSearchController = controller

  try {
    const offset = append ? cardOffset.value : 0

    if (!append) {
      cardImages.value = []
      cardOffset.value = 0
      cardCoverage.value = {}
    }

    const query = searchQuery.value.trim()
    let page: CardImage[]

    if (searchMode.value === 'nlp') {
      // Natural language. The RAG service knows nothing about the caption /
      // description tables, so coverage is fetched separately below.
      const rag = await useRagSearch().search(query, { top_k: CARD_LIMIT, min_similarity: 0.25 })
      page = (rag.results || []).map(r => ({
        fileId: Number(r.file_id),
        fileName: r.filename,
        previewUrl: r.preview_url,
      }))
      // The RAG service DOES report a corpus-wide total, so NLP can show "N of M".
      cardTotal.value = Number.isFinite(rag.total_matching) ? rag.total_matching : null
    } else {

      const params = new URLSearchParams({
        query,
        limit: String(CARD_LIMIT),
        offset: String(offset),
        previewSize: '256',
      })
      for (const [key, state] of Object.entries(cardCoverageFilters.value)) {
        const param = key === 'tags' ? 'hasTags' : key === 'caption' ? 'hasCaption' : 'hasDescription'
        if (state !== 'off') params.set(param, state === 'has' ? 'true' : 'false')
      }

      const rows = await $fetch<Array<{ fileId: string; filename: string; previewUrl: string } & { total?: number }>>(
        `/api/files/search-by-name?${params.toString()}`,
        { signal: controller.signal }
      )
      page = rows.map(r => ({ fileId: Number(r.fileId), fileName: r.filename, previewUrl: r.previewUrl }))

      cardTotal.value = null
    }

    // A response that arrived after a newer request was fired must not be shown.
    if (controller.signal.aborted) return

    cardImages.value.push(...page)
    // THE FIX: advance by what the SERVER returned, never by a client-side filter.
    cardOffset.value += page.length
    cardHasMore.value = page.length >= CARD_LIMIT

    await loadCardCoverage(page.map(p => p.fileId))
  } catch (e: any) {
    // An aborted request is the expected outcome of typing quickly, not an error.
    if (e?.name === 'AbortError' || controller.signal.aborted) return
    console.error('Failed to load images:', e)
  } finally {
    if (!controller.signal.aborted) cardLoading.value = false
  }
}

/**
 * Fetch coverage for a page of cards.
 *
 * Only for the NLP route: name search already applies coverage in SQL and
 * browse-all returns no coverage, so both would otherwise show no indicator.
 */
async function loadCardCoverage(fileIds: number[]) {
  if (fileIds.length === 0) return
  try {
    const { coverage } = await $fetch<{ coverage: Record<string, FileCoverage> }>(
      '/api/files/coverage',
      { method: 'POST', body: { fileIds } }
    )
    cardCoverage.value = { ...cardCoverage.value, ...coverage }
  } catch (e) {
    // Coverage is decorative — a failure must not blank the grid.
    console.warn('[ImageAssignmentPanel] coverage fetch failed:', e)
  }
}

function handleCardScroll(event: Event) {
  const target = event.target as HTMLElement
  const { scrollTop, scrollHeight, clientHeight } = target
  if (scrollHeight - scrollTop - clientHeight < 100) {
    if (cardHasMore.value && !cardLoading.value) {
      loadCardImages(true)
    }
  }
}

/**
 * Restart the card list from the first page.
 */
function resetCardList() {
  cardImages.value = []
  cardOffset.value = 0
  cardHasMore.value = true
  cardCoverage.value = {}
  // Back to "unknown", not 0 — see cardTotal.
  cardTotal.value = null
}

/**
 * Search, mode and filter changes are debounced.
 */
function scheduleCardReload() {
  if (searchDebounceTimer) clearTimeout(searchDebounceTimer)
  searchDebounceTimer = setTimeout(() => {
    resetCardList()
    loadCardImages()
  }, 250)
}

watch(searchQuery, scheduleCardReload)

// Switching mode changes which endpoint answers, so the list must restart.
watch(searchMode, () => {
  scheduleCardReload()
})

// Coverage pills are SQL predicates in name mode, so they re-query too.
watch(cardCoverageFilters, scheduleCardReload, { deep: true })

onUnmounted(() => {
  // Never leave a timer or a request running after the modal is closed.
  if (searchDebounceTimer) clearTimeout(searchDebounceTimer)
  cardSearchController?.abort()
})

// Initial load
onMounted(() => {
  loadCardImages()
})

// Sync with parent
watch(() => props.currentImages, (newImages) => {
  galleryImages.value = [...newImages]
}, { deep: true })

// Ref for the scrollable gallery images container (for auto-scroll)
const galleryScrollContainer = ref<HTMLElement | null>(null)

// Scroll to bottom of gallery images container
async function scrollToBottom() {
  await nextTick()
  if (galleryScrollContainer.value) {
    galleryScrollContainer.value.scrollTop = galleryScrollContainer.value.scrollHeight
  }
}

// Add selected files to gallery
async function addSelectedToGallery() {
  let selectedFileIds: number[] = []
  
  if (viewMode.value === 'tree') {
    // Tree view now provides numeric file IDs directly from FileBrowserTree
    selectedFileIds = Array.from(treeSelectedFileIds.value)
    console.log('[ImageAssignmentPanel] addSelectedToGallery (tree) - file IDs:', selectedFileIds)
  } else {
    // Card view already has numeric file IDs
    selectedFileIds = Array.from(cardSelectedFiles.value)
  }
  
  if (selectedFileIds.length === 0) {
    console.warn('[ImageAssignmentPanel] addSelectedToGallery - no files selected')
    return
  }
  
  try {
    await $fetch(`/api/galleries/${props.galleryId}/images`, {
      method: 'POST',
      body: { fileIds: selectedFileIds },
    })
    
    // Clear selection
    treeSelectedFileIds.value.clear()
    cardSelectedFiles.value.clear()
    
    // Refresh gallery images
    const updated = await $fetch<Array<{
      id: number; galleryId: number; fileId: number;
      displayOrder: number; caption: string | null;
      addedById: number; addedAt: string;
      fileName?: string; path?: string;
    }>>(`/api/galleries/${props.galleryId}/images`)
    
    galleryImages.value = updated
    emit('update:images', updated)
    
    // Scroll to show newly added images
    await scrollToBottom()
  } catch (e: any) {
    alert(e.message || e.statusMessage || 'Failed to add images')
  }
}

// (resolveTreeFileIdsFromPaths removed - FileBrowserTree now emits numeric file IDs directly)

// Remove image from gallery
async function removeImage(imageId: number) {
  try {
    await $fetch(`/api/galleries/${props.galleryId}/images/${imageId}`, {
      method: 'DELETE',
    })
    galleryImages.value = galleryImages.value.filter(img => img.id !== imageId)
    emit('update:images', galleryImages.value)
  } catch (e: any) {
    alert(e.message || 'Failed to remove image')
  }
}

// Add a new caption to an image
async function addCaption(imageId: number) {
  const caption = captionEdits.value[imageId]
  if (!caption || caption.trim() === '') return
  
  try {
    const result = await $fetch<Array<{
      captionId: number; galleryImageId: number; caption: string;
      createdById: number; createdAt: string; updatedAt: string;
    }>>(`/api/galleries/${props.galleryId}/images/${imageId}/captions`, {
      method: 'POST',
      body: { caption: caption.trim() },
    })
    
    const img = galleryImages.value.find((img: any) => img.id === imageId)
    if (img) {
      img.captions = (img.captions || []).concat(result)
    }
    captionEdits.value = {}
  } catch (e: any) {
    alert(e.message || 'Failed to add caption')
  }
}

// Delete a caption from an image
async function deleteCaption(imageId: number, captionId: number) {
  try {
    await $fetch(`/api/galleries/${props.galleryId}/images/${imageId}/captions/${captionId}`, {
      method: 'DELETE',
    })
    
    const img = galleryImages.value.find((img: any) => img.id === imageId)
    if (img) {
      img.captions = img.captions.filter((c: any) => c.captionId !== captionId)
    }
  } catch (e: any) {
    alert(e.message || 'Failed to delete caption')
  }
}

// Reorder images
async function moveImage(imageId: number, direction: 'up' | 'down') {
  const index = galleryImages.value.findIndex(img => img.id === imageId)
  if (
    (direction === 'up' && index === 0) ||
    (direction === 'down' && index === galleryImages.value.length - 1)
  ) return
  
  const newImages = [...galleryImages.value]
  const temp = newImages[index]
  const swapIndex = direction === 'up' ? index - 1 : index + 1
  newImages[index] = newImages[swapIndex]
  newImages[swapIndex] = temp
  
  galleryImages.value = newImages
  
  // Update display orders
  const order = newImages.map((img, i) => ({ id: img.id, order: i + 1 }))
  
  try {
    // Note: We'll need to call reorder API or update each image
    // For now, just update locally
    emit('update:images', newImages)
  } catch (e: any) {
    alert(e.message || 'Failed to reorder')
  }
}

// Drag and drop handlers

/**
 * The card element registry, so a drag can hand the browser an image of the card
 * being moved.
 *
 * Keyed by fileId because the grid re-renders as pages accumulate; a ref array
 * would have to be kept in step with it.
 */
const cardElements = reactive<Record<number, HTMLElement>>({})

/** The card currently being dragged, dimmed at its origin. */
const draggingFileId = ref<number | null>(null)

function onDragStart(fileId: number, event: DragEvent) {
  draggedFileId.value = fileId

  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'copy'
    // Required for native HTML5 drag-and-drop to work
    event.dataTransfer.setData('text/plain', String(fileId))

    const card = cardElements[fileId]
    if (card) {
      const rect = card.getBoundingClientRect()
      const offsetX = event.clientX - rect.left
      const offsetY = event.clientY - rect.top
      event.dataTransfer.setDragImage(card, offsetX, offsetY)
    }

    // After the snapshot, so the ghost stays fully opaque.
    requestAnimationFrame(() => {
      draggingFileId.value = fileId
    })
  }
}


function onDragEnd() {
  draggedFileId.value = null
  draggingFileId.value = null
}

function onDragOver(event: DragEvent) {
  console.log('[DRAG] dragOver on drop target')
  event.preventDefault()
  if (event.dataTransfer) {
    event.dataTransfer.dropEffect = 'copy'
  }
}

async function onDrop(event: DragEvent) {
  console.log('[DRAG] drop - draggedFileId:', draggedFileId.value, 'galleryId:', props.galleryId, 'event:', event.type)
  event.preventDefault()
  if (!draggedFileId.value) {
    console.warn('[DRAG] drop - no draggedFileId, aborting')
    return
  }
  
  try {
    // Convert to number - the server expects number/bigint, not string
    const fileIdNum = Number(draggedFileId.value)
    console.log('[DRAG] Sending POST to /api/galleries/', props.galleryId, '/images with fileIds:', [fileIdNum], '(type:', typeof fileIdNum, ')')
    const result = await $fetch(`/api/galleries/${props.galleryId}/images`, {
      method: 'POST',
      body: { fileIds: [fileIdNum] },
    })
    console.log('[DRAG] POST response:', result)
    
    console.log('[DRAG] Fetching updated gallery images...')
    const updated = await $fetch(`/api/galleries/${props.galleryId}/images`)
    console.log('[DRAG] GET response:', updated)
    galleryImages.value = updated
    emit('update:images', updated)
    console.log('[DRAG] Successfully added image to gallery')
    
    // Scroll to show newly added images
    await scrollToBottom()
  } catch (e: any) {
    console.error('[DRAG] drop error:', e)
    console.error('[DRAG] Error details:', e.message, e.statusCode, e.data)
    alert(e.message || e.statusText || 'Failed to add image: ' + JSON.stringify(e))
  }
  
  draggedFileId.value = null
}

// Preview image
function showPreview(fileId: number, fileName: string) {
  openPreview([{
    fileId,
    filename: fileName,
    previewUrl: getPreviewUrl(fileId, 1080),
  }], fileId)
}

function handleClose() {
  emit('close')
}
</script>

<template>
  <div class="flex flex-col h-full p-4">
    <!-- Header -->
    <div class="flex items-center justify-between pb-3 border-b">
      <div>
        <h3 class="text-lg font-semibold">Assign Images</h3>
        <p class="text-sm text-muted-foreground">
          Add images to "{{ galleryName }}" gallery
        </p>
      </div>
      <Button variant="ghost" size="icon" @click="handleClose">
        <X class="w-4 h-4" />
      </Button>
    </div>

    <!-- View Mode Toggle & Search -->
    <div class="flex items-center gap-2 py-3 border-b">
      <!-- View Mode Toggle -->
      <div class="flex rounded-md border overflow-hidden">
        <button
          class="px-3 py-1.5 text-sm transition-colors"
          :class="viewMode === 'tree' ? 'bg-primary text-primary-foreground' : 'bg-background hover:bg-accent'"
          @click="viewMode = 'tree'"
        >
          Tree
        </button>
        <button
          class="px-3 py-1.5 text-sm transition-colors border-l"
          :class="viewMode === 'cards' ? 'bg-primary text-primary-foreground' : 'bg-background hover:bg-accent'"
          @click="viewMode = 'cards'"
        >
          Cards
        </button>
      </div>

      <!-- Column Count Slider (only visible in cards mode) -->
      <div v-if="viewMode === 'cards'" class="flex items-center gap-2 px-3 py-1.5 rounded-md bg-muted/50">
        <LayoutGrid class="w-4 h-4 text-muted-foreground" />
        <input
          type="range"
          min="1"
          max="6"
          :value="columnCount"
          @input="handleColumnInputChange"
          class="w-24 accent-primary"
        />
        <span class="text-sm font-medium w-5 text-right">{{ columnCount }}</span>
      </div>

      <!--
        Search mode. Mirrors the tree's toggle: filename, or the natural-language
        index. Both are server-side and paginated now.
      -->
      <div class="flex rounded-md border overflow-hidden flex-shrink-0">
        <button
          class="px-2 py-1.5 text-xs flex items-center gap-1 transition-colors"
          :class="searchMode === 'name' ? 'bg-primary text-primary-foreground' : 'bg-background hover:bg-accent'"
          title="Search by filename"
          @click="searchMode = 'name'"
        >
          <Type class="w-3.5 h-3.5" />
          Name
        </button>
        <button
          class="px-2 py-1.5 text-xs flex items-center gap-1 border-l transition-colors"
          :class="searchMode === 'nlp' ? 'bg-primary text-primary-foreground' : 'bg-background hover:bg-accent'"
          title="Search by meaning across the natural-language index"
          @click="searchMode = 'nlp'"
        >
          <Sparkles class="w-3.5 h-3.5" />
          Natural language
        </button>
      </div>

      <!-- Search -->
      <div class="flex-1 relative">
        <Search class="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <Input
          v-model="searchQuery"
          :placeholder="searchMode === 'nlp' ? 'Describe what you are looking for…' : 'Search by filename…'"
          class="pl-9"
        />
      </div>

      <!-- Add Button -->
      <Button @click="addSelectedToGallery" :disabled="selectedCount === 0">
        <Plus class="w-4 h-4 mr-2" />
        Add {{ selectedCount > 0 ? `(${selectedCount})` : '' }}
      </Button>
    </div>

    <!-- Main Content Area -->
    <div class="flex flex-1 gap-0 py-3 overflow-hidden">
      <!-- Left Panel: Image Source. Width is user-adjustable via the divider;
           the right panel is flex-1 and takes the remainder, so one number
           governs the split and the two sides move together. -->
      <div
        class="border rounded-lg flex flex-col overflow-hidden flex-shrink-0"
        :style="{ width: `${leftPanelWidth}px` }"
      >
        <div class="p-3 border-b bg-muted/30">
          <div class="flex items-center justify-between gap-2">
            <span class="text-sm font-medium">
              {{ viewMode === 'tree' ? 'File Browser' : 'All Images' }}
            </span>
            <!--
              Only claims "of M" when M is actually known. The name endpoint returns
              a bare array with no total, so in that mode the count honestly reports
              what is on screen and whether more is pending — rather than comparing
              a growing list against the last page's size, which read "96 of 48".
            -->
            <span v-if="viewMode === 'cards'" class="text-xs text-muted-foreground">
              {{ cardImages.length }}
              <template v-if="cardTotal !== null && cardTotal > cardImages.length">
                of {{ cardTotal }}
              </template>
              <template v-if="cardHasMore">+</template>
              loaded
            </span>
          </div>

          <!--
            Coverage pills for the card view, matching the tree's.
            They are SQL predicates in name mode, so they re-query rather than
            filtering the loaded page — a client-side pill could only ever narrow
            what happened to be on screen.
          -->
          <div v-if="viewMode === 'cards'" class="flex items-center gap-2 flex-wrap mt-2">
            <button
              v-for="pill in coveragePills"
              :key="pill.pipeline"
              @click="cycleCardCoverageFilter(pill.pipeline)"
              :title="`${pill.fullName} — currently: ${pill.state}`"
              class="px-1.5 pt-1 pb-1.5 text-xs rounded-md border transition-colors flex flex-col items-stretch"
              :class="pill.state === 'off'
                ? 'bg-transparent border-transparent text-muted-foreground hover:bg-muted'
                : 'bg-transparent border-current'"
              :style="pill.state !== 'off' ? { color: pill.color } : {}"
            >
              <span class="flex items-center gap-1 leading-none">
                {{ pill.label }}
                <span v-if="pill.state !== 'off'" class="text-[10px] opacity-90">
                  {{ pill.state === 'has' ? '\u2713' : '\u2715' }}
                </span>
              </span>
              <span class="flex w-full rounded-full overflow-hidden mt-1" style="height: 3px">
                <span
                  v-for="seg in pill.segments"
                  :key="seg.key"
                  class="flex-1"
                  :style="{ backgroundColor: seg.color, opacity: seg.emphasis }"
                />
              </span>
            </button>

            <button
              v-if="activeCardCoverageCount > 0"
              @click="clearCardCoverageFilters"
              class="text-xs text-primary hover:underline"
            >
              Clear
            </button>
          </div>
        </div>
        
        <div class="flex-1 overflow-y-auto p-2" @scroll="handleCardScroll">
          <!-- Tree View -->
          <div v-if="viewMode === 'tree'" class="h-full flex flex-col">
            <!-- FileBrowserTree loads its own folders from /api/tags-and-tagging/accessible-folders on mount -->
            <!-- hideTagDescribeButton=true hides "Tag & Describe" button, hideStagedFilter=true hides "Staged" filter -->
            <FileBrowserTree
              :accessible-folders="[]"
              :hide-tag-describe-button="true"
              :hide-staged-filter="true"
              @update:selected-file-ids="handleTreeSelectionChange"
            />
          </div>

          <!-- Card View (Dynamic Columns) -->
          <div v-else :style="{ gridTemplateColumns: `repeat(${columnCount}, 1fr)` }" class="grid gap-4">
            <div
              v-for="image in cardImages"
              :key="image.fileId"
              :ref="el => { if (el) cardElements[image.fileId] = el as HTMLElement }"
              class="relative group rounded-md bg-muted/30 border cursor-pointer flex flex-col overflow-hidden"
              :class="[
                cardSelectedFiles.has(image.fileId) ? 'ring-2 ring-primary' : '',
                draggingFileId === image.fileId ? 'opacity-[0.88]' : '',
              ]"
              draggable="true"
              @click="cardSelectedFiles.has(image.fileId) ? cardSelectedFiles.delete(image.fileId) : cardSelectedFiles.add(image.fileId)"
              @dblclick="showPreview(image.fileId, image.fileName)"
              @dragstart="onDragStart(image.fileId, $event)"
              @dragend="onDragEnd"
            >

              <div class="relative w-full aspect-square overflow-hidden bg-muted/40">
                <img
                  :src="getPreviewUrl(image.fileId, 256)"
                  :alt="image.fileName"
                  class="absolute inset-0 w-full h-full object-cover pointer-events-none"
                  loading="lazy"
                  decoding="async"
                  @load="markPreviewLoaded(image.fileId, true)"
                  @error="markPreviewLoaded(image.fileId, false)"
                />
                <!-- Placeholder for a preview still loading or one that never arrives -->
                <div
                  v-if="loadedPreviews[image.fileId] !== true"
                  class="absolute inset-0 flex items-center justify-center pointer-events-none"
                >
                  <ImageIcon class="w-6 h-6 text-muted-foreground/50" />
                </div>
              </div>
              <!-- Selection checkbox -->
              <div v-if="cardSelectedFiles.has(image.fileId)" class="absolute inset-0 bg-primary/30 flex items-center justify-center">
                <div class="w-5 h-5 bg-primary rounded-full flex items-center justify-center">
                  <svg class="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="3">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
                  </svg>
                </div>
              </div>
              <!-- Tooltip -->
              <div class="absolute bottom-0 left-0 right-0 p-1 bg-black/60 text-white text-[10px] truncate opacity-0 group-hover:opacity-100 transition-opacity">
                {{ image.fileName }}
              </div>
              <FileCoverageIndicator
                :coverage="cardCoverage[String(image.fileId)] || image.coverage"
                variant="tabs"
                thickness="md"
                class="flex-shrink-0"
              />
            </div>
          </div>

          <!-- Loading more indicator -->
          <div v-if="cardLoading" class="flex items-center justify-center py-4">
            <Loader2 class="w-5 h-5 animate-spin text-muted-foreground" />
          </div>

          <!-- Empty state -->
          <div v-if="!cardLoading && cardImages.length === 0" class="text-center py-8 text-muted-foreground text-sm">
            <ImageIcon class="w-8 h-8 mx-auto mb-2 opacity-50" />
            <p>No images found</p>
          </div>
        </div>
      </div>

      <!-- Divider: drag (or focus + arrow keys) to rebalance the two panels -->
      <PanelResizer
        v-model:left-width-px="leftPanelWidth"
        :min-px="260"
        :max-px="720"
        class="mx-1.5"
      />

      <!-- Right Panel: Gallery Images (Drop Target). flex-1 — it takes whatever
           the left panel does not, so the two are always complementary. -->
      <div
        class="flex-1 min-w-0 border rounded-lg flex flex-col overflow-hidden"
        :class="draggedFileId !== null ? 'ring-2 ring-primary ring-dashed' : ''"
        @dragover.prevent="onDragOver"
        @drop.prevent="onDrop"
      >
        <div class="p-3 border-b bg-muted/30 flex items-center justify-between">
          <span class="text-sm font-medium">
            Gallery Images ({{ galleryImages.length }})
          </span>
          <div class="flex gap-2">
            <Button variant="ghost" size="sm">
              <ArrowLeftRight class="w-3 h-3 mr-1" />
              Transfer
            </Button>
          </div>
        </div>

        <!-- Inner drop zone - only handles dragover to allow the outer container's drop handler to fire -->
        <div
          ref="galleryScrollContainer"
          class="flex-1 overflow-y-auto p-3"
          @dragover.prevent="onDragOver"
        >
          <div v-if="galleryImages.length === 0" class="text-center py-12 text-muted-foreground">
            <ImageIcon class="w-12 h-12 mx-auto mb-3 opacity-50" />
            <p class="text-sm">No images in this gallery</p>
            <p class="text-xs mt-1">Drag images here or use the file browser</p>
          </div>

          <div v-else class="space-y-2">
            <div
              v-for="(image, index) in galleryImages"
              :key="image.id"
              class="flex items-center gap-3 p-2 rounded-lg border hover:bg-muted/50 transition-colors group"
              @dragstart.stop="draggedFileId = image.fileId"
              @dragend.stop="draggedFileId = null"
            >
              <!-- Order & Controls -->
              <div class="flex flex-col gap-1">
                <button
                  class="w-5 h-5 flex items-center justify-center hover:bg-muted rounded"
                  :disabled="index === 0"
                  @click="moveImage(image.id, 'up')"
                >
                  <ArrowUp class="w-3 h-3" />
                </button>
                <button
                  class="w-5 h-5 flex items-center justify-center hover:bg-muted rounded"
                  :disabled="index === galleryImages.length - 1"
                  @click="moveImage(image.id, 'down')"
                >
                  <ArrowDown class="w-3 h-3" />
                </button>
              </div>

              <!-- Thumbnail with caption editor button (larger) -->
              <div class="relative">
                <img
                  :src="getPreviewUrl(image.fileId, 256)"
                  :alt="image.captions?.[0]?.caption || image.fileName || ''"
                  class="w-20 h-20 rounded object-cover cursor-pointer"
                  @click="showPreview(image.fileId, image.fileName || '')"
                />
                <button
                  class="absolute -top-1 -right-1 p-1 rounded-full bg-primary text-primary-foreground opacity-0 group-hover:opacity-100 transition-opacity shadow-sm"
                  @click.stop="openCaptionSelector(image)"
                  title="Edit captions"
                >
                  <Pencil class="w-3 h-3" />
                </button>
              </div>

              <!-- Info -->
              <div class="flex-1 min-w-0">
                <p class="text-sm font-medium truncate">{{ image.fileName || `File ${image.fileId}` }}</p>
                
                <!-- Display existing captions -->
                <div v-if="image.captions?.length" class="mt-1 space-y-1">
                  <div v-for="cap in image.captions" :key="cap.captionId" class="flex items-center gap-1">
                    <span class="text-xs text-muted-foreground">{{ cap.caption }}</span>
                    <button
                      class="text-xs text-destructive hover:text-destructive/80"
                      @click="deleteCaption(image.id, cap.captionId)"
                    >
                      ×
                    </button>
                  </div>
                </div>
                
                <!-- Add new caption input -->
                <input
                  v-model="captionEdits[image.id]"
                  placeholder="Add caption..."
                  class="w-full text-xs mt-1 px-2 py-1 rounded border bg-transparent hover:border-input focus:border-ring focus:outline-none focus:ring-1 focus:ring-ring"
                  @blur="addCaption(image.id)"
                  @keyup.enter="addCaption(image.id)"
                />
              </div>

              <!-- Remove Button -->
              <Button
                variant="ghost"
                size="icon"
                class="opacity-0 group-hover:opacity-100 transition-opacity"
                @click="removeImage(image.id)"
              >
                <X class="w-4 h-4 text-destructive" />
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Footer -->
    <div class="flex items-center justify-between pt-3 border-t">
      <p class="text-xs text-muted-foreground">
        Click to select, double-click to preview, drag to add
      </p>
      <div class="flex gap-2">
        <Button variant="outline" @click="handleClose">Done</Button>
      </div>
    </div>

    <!-- Image Preview Modal -->
    <ImagePreviewModal :state="previewState" :close="closePreview" :navigate="() => {}" />

    <!-- Caption Selector Panel -->
    <CaptionSelectorPanel
      v-if="selectedCaptionImage && showCaptionSelector"
      :gallery-id="galleryId"
      :image-id="selectedCaptionImage.imageId"
      :file-id="selectedCaptionImage.fileId"
      :current-captions="selectedCaptionImage.captions"
      @close="showCaptionSelector = false"
      @update:captions="handleCaptionsUpdate"
    />
  </div>
</template>
