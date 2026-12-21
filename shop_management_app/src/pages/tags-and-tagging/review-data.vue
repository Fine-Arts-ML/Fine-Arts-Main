<script setup lang="ts">
import { onMounted, ref, computed } from 'vue'
import { useAuth } from '~/composables/useAuth'
import { useTagPipeline } from '~/composables/useTagPipeline'
import {
  Tag,
  FileText,
  Type,
  Layers,
  CheckCircle,
  XCircle,
  Loader2,
  Plus,
  Trash2,
  Save,
  ArrowLeft,
  Upload,
  Pencil,
  X,
  Check,
  Square,
  SquareCheck,
  ChevronUp,
  ChevronDown,
  ClipboardCheck,
} from 'lucide-vue-next'

const { isAdmin } = useAuth()
const { selectedFiles } = useTagPipeline()

definePageMeta({
  middleware: 'tags-pipeline',
})

useHead({
  title: 'Review Data - Tags & Tagging',
})

// ========== Types ==========
type ContentFilter = 'all' | 'tags' | 'descriptions' | 'captions'

interface StagedTag {
  id: number
  name: string
}

interface StagedDescription {
  id: number
  description: string
  createdAt: string
}

interface StagedCaption {
  id: number
  caption: string
  createdAt: string
}

interface FileStagedData {
  fileId: string
  fileName: string
  filePath: string
  tags: StagedTag[]
  descriptions: StagedDescription[]
  captions: StagedCaption[]
}

interface ApiResponse {
  success: boolean
  tagsByFile: Record<string, StagedTag[]>
  descriptionsByFile: Record<string, StagedDescription[]>
  captionsByFile: Record<string, StagedCaption[]>
  fileMetadata: Record<string, { fileName: string; filePath: string }>
  summary: {
    totalFilesWithTags: number
    totalFilesWithDescriptions: number
    totalFilesWithCaptions: number
    totalStagedTags: number
    totalStagedDescriptions: number
    totalStagedCaptions: number
  }
}

// ========== State ==========
const loading = ref(true)
const pushing = ref(false)
const pushLoading = ref<'tags' | 'descriptions' | 'captions' | 'both' | 'all' | null>(null)
const message = ref<{ type: 'success' | 'error'; text: string } | null>(null)
// `activeFilter` replaces the old tab bar: one table, four visibility states.
const activeFilter = ref<ContentFilter>('all')
const selectedFilesSet = ref<Set<string>>(new Set())
const fileDataMap = ref<Map<string, FileStagedData>>(new Map())
const summary = ref({
  totalFilesWithTags: 0,
  totalFilesWithDescriptions: 0,
  totalFilesWithCaptions: 0,
  totalStagedTags: 0,
  totalStagedDescriptions: 0,
  totalStagedCaptions: 0,
})

// For adding new tags
const newTagInput = ref('')
const addingTagTo = ref<string | null>(null)

// For renaming a single staged tag pill in place
const editingTagId = ref<number | null>(null)
const editingTagText = ref('')

// For editing descriptions
const editingDescId = ref<number | null>(null)
const editingDescText = ref('')

// For editing captions
const editingCapId = ref<number | null>(null)
const editingCapText = ref('')

// Expansion state for file rows (tags/descriptions collapsible)
const expandedFiles = ref<Set<string>>(new Set())

// ========== Delete by File State ==========
const showDeleteConfirm = ref(false)
const deleteTargetFileIds = ref<string[]>([])
const deleteType = ref<DeleteTypeOption>('all')
const deleting = ref(false)

// Toggle file row expansion
function toggleFileExpansion(fileId: string): void {
  if (expandedFiles.value.has(fileId)) {
    expandedFiles.value.delete(fileId)
  } else {
    expandedFiles.value.add(fileId)
  }
}

// Check if a file row is expanded
function isFileExpanded(fileId: string): boolean {
  return expandedFiles.value.has(fileId)
}

// ========== Computed ==========
const fileList = computed(() => Array.from(fileDataMap.value.values()))

const hasData = computed(() => fileList.value.length > 0)

const selectedCount = computed(() => selectedFilesSet.value.size)

const hasSelectedFiles = computed(() => selectedFilesSet.value.size > 0)

const allSelected = computed(() => {
  if (fileList.value.length === 0) return false
  return fileList.value.every(f => selectedFilesSet.value.has(f.fileId))
})

const tagFileCount = computed(() => fileList.value.filter(f => f.tags.length > 0).length)
const descFileCount = computed(() => fileList.value.filter(f => f.descriptions.length > 0).length)
const captionFileCount = computed(() => fileList.value.filter(f => f.captions.length > 0).length)

/**
 * Single source of truth for what the table renders.
 * Previously each tab iterated the full fileList, so every tab appeared to show all
 * data - only the per-type sub-blocks were ever hidden.
 */
const visibleFiles = computed(() => {
  switch (activeFilter.value) {
    case 'tags':
      return fileList.value.filter(f => f.tags.length > 0)
    case 'descriptions':
      return fileList.value.filter(f => f.descriptions.length > 0)
    case 'captions':
      return fileList.value.filter(f => f.captions.length > 0)
    default:
      return fileList.value
  }
})

/** Filter chips rendered in the filter bar, each with a live count. */
const filterOptions = computed<Array<{ id: ContentFilter; label: string; count: number }>>(() => [
  { id: 'all', label: 'All', count: fileList.value.length },
  { id: 'tags', label: 'Tags', count: tagFileCount.value },
  { id: 'descriptions', label: 'Descriptions', count: descFileCount.value },
  { id: 'captions', label: 'Captions', count: captionFileCount.value },
])

/**
 * Options for the delete dialog, driven from data so the button markup stays in one
 * place. 'both' keeps its historical meaning (tags + descriptions, no captions).
 */
type DeleteTypeOption = 'tags' | 'descriptions' | 'captions' | 'both' | 'all'
const deleteTypeOptions: Array<{ id: DeleteTypeOption; label: string }> = [
  { id: 'tags', label: 'Tags' },
  { id: 'descriptions', label: 'Descriptions' },
  { id: 'captions', label: 'Captions' },
  { id: 'both', label: 'Tags + Desc' },
  { id: 'all', label: 'Everything' },
]

/** True when every visible row is selected (drives the header select-all checkbox). */
const allVisibleSelected = computed(() =>
  visibleFiles.value.length > 0 &&
  visibleFiles.value.every(f => selectedFilesSet.value.has(f.fileId))
)

/** How many of the currently visible rows are selected. */
const visibleSelectedCount = computed(() =>
  visibleFiles.value.filter(f => selectedFilesSet.value.has(f.fileId)).length
)

// ========== Methods ==========
async function fetchStagedData() {
  loading.value = true
  message.value = null
  try {
    const result = await $fetch<ApiResponse>('/api/settings/rag-index/staging/fetch', {
      method: 'GET',
    })

    if (result.success) {
      const map = new Map<string, FileStagedData>()
      const fileMetadata = result.fileMetadata || {}

      const emptyRow = (fileId: string): FileStagedData => {
        const meta = fileMetadata[fileId] || { fileName: fileId, filePath: fileId }
        return {
          fileId,
          fileName: meta.fileName,
          filePath: meta.filePath,
          tags: [],
          descriptions: [],
          captions: [],
        }
      }

      // Build file list from tags
      for (const [fileId, tags] of Object.entries(result.tagsByFile || {})) {
        if (!map.has(fileId)) map.set(fileId, emptyRow(fileId))
        map.get(fileId)!.tags = tags
      }

      // Build file list from descriptions
      for (const [fileId, descriptions] of Object.entries(result.descriptionsByFile || {})) {
        if (!map.has(fileId)) map.set(fileId, emptyRow(fileId))
        map.get(fileId)!.descriptions = descriptions
      }

      // Build file list from captions
      for (const [fileId, captions] of Object.entries(result.captionsByFile || {})) {
        if (!map.has(fileId)) map.set(fileId, emptyRow(fileId))
        map.get(fileId)!.captions = captions
      }

      fileDataMap.value = map
      summary.value = {
        ...summary.value,
        ...result.summary,
      }
    }
  } catch (error: any) {
    message.value = { type: 'error', text: error.message || 'Failed to fetch staged data' }
  } finally {
    loading.value = false
  }
}

function toggleFileSelection(fileId: string) {
  const set = selectedFilesSet.value
  if (set.has(fileId)) {
    set.delete(fileId)
    selectedFilesSet.value = new Set(set)
  } else {
    const newSet = new Set(set)
    newSet.add(fileId)
    selectedFilesSet.value = newSet
  }
}

/** Select every row currently visible under the active filter. */
function selectAll() {
  const newSet = new Set<string>()
  for (const file of visibleFiles.value) {
    newSet.add(file.fileId)
  }
  selectedFilesSet.value = newSet
}

/**
 * Deselect only the visible rows, preserving any selection made under a
 * different filter — otherwise switching filters would silently lose work.
 */
function deselectAll() {
  const newSet = new Set(selectedFilesSet.value)
  for (const file of visibleFiles.value) {
    newSet.delete(file.fileId)
  }
  selectedFilesSet.value = newSet
}

/** Toggle every visible row at once (used by the table header checkbox). */
function toggleSelectAllVisible() {
  if (allVisibleSelected.value) {
    deselectAll()
  } else {
    selectAll()
  }
}

async function pushToProduction(type: 'tags' | 'descriptions' | 'captions' | 'both' | 'all') {
  pushLoading.value = type
  pushing.value = true
  message.value = null

  try {
    const body: Record<string, any> = { type }

    if (hasSelectedFiles.value) {
      body.file_ids = Array.from(selectedFilesSet.value)
    }

    const result = await $fetch('/api/settings/rag-index/staging/push-to-db', {
      method: 'POST',
      body,
    })

    if (result.success) {
      // Surface skipped captions (e.g. file not in oc_filecache) instead of hiding them
      const skipped = Array.isArray(result.captionsSkipped) ? result.captionsSkipped.length : 0
      const skippedNote = skipped > 0 ? `, ${skipped} caption(s) skipped` : ''

      message.value = {
        type: 'success',
        text: `Successfully pushed ${type}: ${result.tagsPushed || 0} tags, ${result.descriptionsPushed || 0} descriptions, ${result.captionsPushed || 0} captions${skippedNote}`,
      }
      // Refresh data
      await fetchStagedData()
    } else {
      message.value = { type: 'error', text: result.error || 'Failed to push data' }
    }
  } catch (error: any) {
    message.value = { type: 'error', text: error.message || 'Failed to push data' }
  } finally {
    pushLoading.value = null
    pushing.value = false
  }
}

async function addTagToFile(fileId: string) {
  const tagName = newTagInput.value.trim()
  if (!tagName) return

  try {
    await $fetch('/api/settings/rag-index/staging/update', {
      method: 'PUT',
      body: {
        operation: 'add_tag',
        targetId: 0,
        fileId,
        data: { tagName },
      },
    })
    newTagInput.value = ''
    addingTagTo.value = null
    await fetchStagedData()
  } catch (error: any) {
    message.value = { type: 'error', text: error.message || 'Failed to add tag' }
  }
}

async function removeTag(fileId: string, tagId: number) {
  try {
    await $fetch('/api/settings/rag-index/staging/update', {
      method: 'PUT',
      body: {
        operation: 'remove_tag',
        targetId: tagId,
        fileId,
        data: {},
      },
    })
    await fetchStagedData()
  } catch (error: any) {
    message.value = { type: 'error', text: error.message || 'Failed to remove tag' }
  }
}

function startEditingTag(tag: StagedTag) {
  editingTagId.value = tag.id
  editingTagText.value = tag.name
}

function cancelEditingTag() {
  editingTagId.value = null
  editingTagText.value = ''
}

/**
 * Rename a staged tag. Implemented as remove + add rather than a dedicated
 * endpoint: the staging tag rows are session-scoped and orphaned tag rows are
 * cleaned up automatically, so re-adding under the new name is equivalent.
 */
async function saveEditingTag(fileId: string, tagId: number) {
  const nextName = editingTagText.value.trim()
  if (!nextName) {
    message.value = { type: 'error', text: 'Tag name cannot be empty' }
    return
  }

  try {
    await $fetch('/api/settings/rag-index/staging/update', {
      method: 'PUT',
      body: { operation: 'remove_tag', targetId: tagId, fileId, data: {} },
    })
    await $fetch('/api/settings/rag-index/staging/update', {
      method: 'PUT',
      body: { operation: 'add_tag', targetId: 0, fileId, data: { tagName: nextName } },
    })
    editingTagId.value = null
    editingTagText.value = ''
    await fetchStagedData()
  } catch (error: any) {
    message.value = { type: 'error', text: error.message || 'Failed to rename tag' }
  }
}

function startEditingDesc(desc: StagedDescription) {
  editingDescId.value = desc.id
  editingDescText.value = desc.description
}

function cancelEditingDesc() {
  editingDescId.value = null
  editingDescText.value = ''
}

async function saveEditingDesc(fileId: string, descId: number) {
  try {
    await $fetch('/api/settings/rag-index/staging/update', {
      method: 'PUT',
      body: {
        operation: 'update_description',
        targetId: descId,
        fileId,
        data: { description: editingDescText.value },
      },
    })
    editingDescId.value = null
    editingDescText.value = ''
    await fetchStagedData()
  } catch (error: any) {
    message.value = { type: 'error', text: error.message || 'Failed to save description' }
  }
}

function startEditingCaption(cap: StagedCaption) {
  editingCapId.value = cap.id
  editingCapText.value = cap.caption
}

function cancelEditingCaption() {
  editingCapId.value = null
  editingCapText.value = ''
}

async function saveEditingCaption(fileId: string, capId: number) {
  try {
    await $fetch('/api/settings/rag-index/staging/update', {
      method: 'PUT',
      body: {
        operation: 'update_caption',
        targetId: capId,
        fileId,
        data: { caption: editingCapText.value },
      },
    })
    editingCapId.value = null
    editingCapText.value = ''
    await fetchStagedData()
  } catch (error: any) {
    message.value = { type: 'error', text: error.message || 'Failed to save caption' }
  }
}

async function deleteCaption(fileId: string, capId: number) {
  try {
    await $fetch('/api/settings/rag-index/staging/delete', {
      method: 'DELETE',
      query: { type: 'caption', id: String(capId) },
    })
    await fetchStagedData()
  } catch (error: any) {
    message.value = { type: 'error', text: error.message || 'Failed to delete caption' }
  }
}

async function deleteDescription(fileId: string, descId: number) {
  try {
    await $fetch('/api/settings/rag-index/staging/delete', {
      method: 'DELETE',
      query: { type: 'description', id: String(descId) },
    })
    await fetchStagedData()
  } catch (error: any) {
    message.value = { type: 'error', text: error.message || 'Failed to delete description' }
  }
}

// ========== Delete by File Functions ==========
function openDeleteConfirm(fileId: string): void {
  deleteTargetFileIds.value = [fileId]
  deleteType.value = 'both'
  showDeleteConfirm.value = true
}

function openBulkDeleteConfirm(): void {
  deleteTargetFileIds.value = Array.from(selectedFilesSet.value)
  deleteType.value = 'both'
  showDeleteConfirm.value = true
}

async function confirmDelete(): Promise<void> {
  if (deleteTargetFileIds.value.length === 0) return
  
  deleting.value = true
  showDeleteConfirm.value = false
  
  try {
    const result = await $fetch('/api/settings/rag-index/staging/delete-by-file', {
      method: 'POST',
      body: {
        file_ids: deleteTargetFileIds.value,
        type: deleteType.value
      }
    })

    if (result.success) {
      message.value = {
        type: 'success',
        text: `Deleted ${deleteType.value} for ${deleteTargetFileIds.value.length} file(s)`
      }
      // Clear selections and refresh
      selectedFilesSet.value = new Set()
      await fetchStagedData()
    } else {
      message.value = { type: 'error', text: result.error || 'Failed to delete staging data' }
    }
  } catch (error: any) {
    message.value = { type: 'error', text: error.message || 'Failed to delete staging data' }
  } finally {
    deleting.value = false
    deleteTargetFileIds.value = []
  }
}

function cancelDelete(): void {
  showDeleteConfirm.value = false
  deleteTargetFileIds.value = []
}

function formatFileName(filePath: string): string {
  const parts = filePath.split('/')
  return parts[parts.length - 1] || filePath
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB'
}

// Check if file is likely an image (by extension)
function isImageFile(fileName: string): boolean {
  const imageExtensions = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.svg', '.ico']
  const lowerName = fileName.toLowerCase()
  return imageExtensions.some(ext => lowerName.endsWith(ext))
}

// ========== Lifecycle ==========
onMounted(() => {
  fetchStagedData()
})
</script>

<template>
  <div class="p-6 space-y-6">
    <!-- Page header — shared component, matches App Settings + DESIGN_PLAN §4.2 -->
    <PageHeader
      title="Review Data"
      description="Review AI-generated tags, descriptions and captions before pushing them to the database."
      :icon="ClipboardCheck"
    />

    <!-- Message Banner -->
    <div
      v-if="message"
      class="p-4 rounded-lg flex items-center gap-3"
      :class="message.type === 'success' ? 'bg-green-50 dark:bg-green-900/20 text-green-800 dark:text-green-300 border border-green-200 dark:border-green-800' : 'bg-red-50 dark:bg-red-900/20 text-red-800 dark:text-red-300 border border-red-200 dark:border-red-800'"
    >
      <component :is="message.type === 'success' ? CheckCircle : XCircle" class="w-5 h-5 flex-shrink-0" />
      <span>{{ message.text }}</span>
      <button @click="message = null" class="ml-auto p-1 hover:opacity-70">
        <X class="w-4 h-4" />
      </button>
    </div>

    <!-- Loading State -->
    <div v-if="loading" class="flex items-center justify-center py-20">
      <div class="flex flex-col items-center gap-4">
        <Loader2 class="w-12 h-12 animate-spin text-blue-600" />
        <p class="text-gray-600 dark:text-gray-400">Loading staged data...</p>
      </div>
    </div>

    <!-- Empty State -->
    <div v-else-if="!hasData" class="flex flex-col items-center justify-center py-20">
      <Layers class="w-16 h-16 text-muted-foreground mb-4" />
      <h3 class="text-xl font-semibold text-foreground mb-2">No Staged Data</h3>
      <p class="text-sm text-muted-foreground mb-6 text-center max-w-md">
        There are no staged tags, descriptions or captions to review. Generate them on the
        "Tags & Descriptions" page first.
      </p>
      <NuxtLink
        to="/tags-and-tagging/tags"
        class="inline-flex items-center gap-2 h-10 px-4 rounded-md text-sm font-medium transition-colors bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        Go to Tags & Descriptions
      </NuxtLink>
    </div>

    <!-- Main Content -->
    <div v-else class="space-y-4">
      <!-- Summary Cards -->
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <div class="bg-card border border-border rounded-lg p-4 text-center">
          <div class="text-2xl font-bold text-foreground">{{ fileList.length }}</div>
          <div class="text-sm text-muted-foreground mt-1">Files Staged</div>
        </div>
        <div class="bg-card border border-border rounded-lg p-4 text-center">
          <div class="text-2xl font-bold text-blue-600 dark:text-blue-400">{{ summary.totalStagedTags }}</div>
          <div class="text-sm text-muted-foreground mt-1">Staged Tags</div>
        </div>
        <div class="bg-card border border-border rounded-lg p-4 text-center">
          <div class="text-2xl font-bold text-purple-600 dark:text-purple-400">{{ summary.totalStagedDescriptions }}</div>
          <div class="text-sm text-muted-foreground mt-1">Staged Descriptions</div>
        </div>
        <div class="bg-card border border-border rounded-lg p-4 text-center">
          <div class="text-2xl font-bold text-teal-600 dark:text-teal-400">{{ summary.totalStagedCaptions }}</div>
          <div class="text-sm text-muted-foreground mt-1">Staged Captions</div>
        </div>
      </div>

      <!-- ===== Action bar (above the table) ===== -->
      <div class="bg-muted rounded-t-lg border border-border px-4 py-3">
        <div class="flex items-center justify-between flex-wrap gap-3">
          <div class="flex items-center gap-3">
            <span class="text-sm text-muted-foreground">
              <template v-if="hasSelectedFiles">
                {{ selectedCount }} file(s) selected — only selected will be pushed
              </template>
              <template v-else>
                Select rows, or push everything currently staged
              </template>
            </span>
          
          </div>
          <div class="flex items-center gap-2 flex-wrap">
              <button
              v-if="hasSelectedFiles"
              @click="openBulkDeleteConfirm"
              :disabled="deleting"
              class="inline-flex items-center gap-2 h-9 px-3 rounded-md text-sm font-medium transition-colors bg-destructive text-destructive-foreground hover:bg-destructive/90 disabled:pointer-events-none disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <Trash2 class="w-4 h-4" />
              Delete Selected
            </button>
            <button
              @click="pushToProduction('tags')"
              :disabled="pushing"
              class="inline-flex items-center gap-2 h-9 px-3 rounded-md text-sm font-medium transition-colors bg-primary text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <component :is="pushLoading === 'tags' ? Loader2 : Tag" class="w-4 h-4" :class="{ 'animate-spin': pushLoading === 'tags' }" />
              Push Tags
            </button>
            <button
              @click="pushToProduction('descriptions')"
              :disabled="pushing"
              class="inline-flex items-center gap-2 h-9 px-3 rounded-md text-sm font-medium transition-colors bg-primary text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <component :is="pushLoading === 'descriptions' ? Loader2 : FileText" class="w-4 h-4" :class="{ 'animate-spin': pushLoading === 'descriptions' }" />
              Push Descriptions
            </button>
            <button
              @click="pushToProduction('captions')"
              :disabled="pushing"
              class="inline-flex items-center gap-2 h-9 px-3 rounded-md text-sm font-medium transition-colors bg-primary text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <component :is="pushLoading === 'captions' ? Loader2 : Type" class="w-4 h-4" :class="{ 'animate-spin': pushLoading === 'captions' }" />
              Push Captions
            </button>
            <button
              @click="pushToProduction('all')"
              :disabled="pushing"
               class="inline-flex items-center gap-2 h-9 px-3 rounded-md text-sm font-medium transition-colors bg-primary text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <component :is="pushLoading === 'all' ? Loader2 : Upload" class="w-4 h-4" :class="{ 'animate-spin': pushLoading === 'all' }" />
              Push All
            </button>
          </div>
        </div>
      </div>

      <!-- ===== Filter bar ===== -->
      <div class="bg-muted/50 border-x border-border px-4 py-3 flex items-center justify-between gap-4 flex-wrap">
        <div class="flex items-center gap-2 flex-wrap" role="tablist" aria-label="Filter staged rows by content type">
          <button
            v-for="option in filterOptions"
            :key="option.id"
            @click="activeFilter = option.id"
            :aria-selected="activeFilter === option.id"
            :class="activeFilter === option.id
              ? 'bg-background text-foreground border-border shadow-sm'
              : 'bg-transparent text-muted-foreground border-transparent hover:text-foreground hover:bg-background/60'"
            class="inline-flex items-center gap-2 h-9 px-3 rounded-md text-sm font-medium border transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            <component
              :is="option.id === 'tags' ? Tag : option.id === 'descriptions' ? FileText : option.id === 'captions' ? Type : Layers"
              class="w-4 h-4"
            />
            {{ option.label }}
            <span class="text-xs font-semibold px-1.5 py-0.5 rounded-full bg-secondary text-secondary-foreground">
              {{ option.count }}
            </span>
          </button>
        </div>

      </div>

      <!-- ===== Unified staged-data table ===== -->
      <div class="bg-card border border-t-0 border-border rounded-b-lg overflow-hidden">
        <!-- Empty state for the active filter -->
        <div v-if="visibleFiles.length === 0" class="px-4 py-12 text-center">
          <p class="text-sm text-muted-foreground">
            No staged rows match this filter.
          </p>
        </div>

        <!-- Table header -->
        <div
          v-else
          class="grid grid-cols-[2.5rem_1fr_10rem_7rem_3rem] items-center gap-3 bg-muted border-b border-border px-4 py-3"
        >
          <button
            @click="toggleSelectAllVisible"
            class="justify-self-start"
            :title="allVisibleSelected ? 'Deselect all shown' : 'Select all shown'"
          >
            <component :is="allVisibleSelected ? SquareCheck : Square" class="w-5 h-5 text-muted-foreground hover:text-foreground" />
          </button>
          <div class="text-xs font-semibold uppercase tracking-wider text-muted-foreground">File</div>
          <div class="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Staged Content</div>
          <div class="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Counts</div>
          <div class="text-xs font-semibold uppercase tracking-wider text-muted-foreground text-right">Actions</div>
        </div>

        <!-- Rows -->
        <div v-if="visibleFiles.length > 0" class="divide-y divide-border">
          <div
            v-for="file in visibleFiles"
            :key="file.fileId"
            class="px-4 py-3 hover:bg-muted/50 transition-colors"
            :class="selectedFilesSet.has(file.fileId) ? 'bg-accent/40' : ''"
          >
            <!-- Row: summary -->
            <div class="grid grid-cols-[2.5rem_1fr_10rem_7rem_3rem] items-center gap-3">
              <button @click="toggleFileSelection(file.fileId)" class="justify-self-start">
                <component :is="selectedFilesSet.has(file.fileId) ? SquareCheck : Square" class="w-5 h-5 text-muted-foreground hover:text-foreground" />
              </button>

              <div class="flex items-center gap-3 min-w-0">
                <button
                  @click.stop="toggleFileExpansion(file.fileId)"
                  class="flex-shrink-0 text-muted-foreground hover:text-foreground transition-colors"
                  :title="isFileExpanded(file.fileId) ? 'Collapse' : 'Expand'"
                >
                  <ChevronUp v-if="isFileExpanded(file.fileId)" class="w-4 h-4" />
                  <ChevronDown v-else class="w-4 h-4" />
                </button>

                <div v-if="isImageFile(file.fileName)" class="flex-shrink-0">
                  <img
                    :src="`/api/files/preview-proxy/${file.fileId}?x=64&y=64`"
                    :alt="file.fileName"
                    class="w-10 h-10 rounded-md object-cover border border-border"
                    loading="lazy"
                  />
                </div>

                <div class="min-w-0">
                  <p class="text-sm text-foreground truncate max-w-xs">{{ file.fileName }}</p>
                  <p class="text-xs text-muted-foreground truncate max-w-xs">{{ file.filePath }}</p>
                </div>
              </div>

              <!-- Content type chips present on this row -->
              <div class="flex items-center gap-1.5 flex-wrap">
                <span
                  v-if="file.tags.length"
                  class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300"
                >Tags</span>
                <span
                  v-if="file.descriptions.length"
                  class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300"
                >Desc</span>
                <span
                  v-if="file.captions.length"
                  class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-teal-100 text-teal-800 dark:bg-teal-900/30 dark:text-teal-300"
                >Caption</span>
              </div>

              <div class="text-xs text-muted-foreground">
                {{ file.tags.length }}t · {{ file.descriptions.length }}d · {{ file.captions.length }}c
              </div>

              <div class="flex items-center justify-end gap-1">
                <button
                  @click="openDeleteConfirm(file.fileId)"
                  class="inline-flex h-9 w-9 items-center justify-center rounded-md transition-colors text-muted-foreground hover:bg-destructive/10 hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                  title="Delete staged data for this file"
                >
                  <Trash2 class="w-4 h-4" />
                </button>
              </div>
            </div>

            <!-- Expanded detail -->
            <div v-if="isFileExpanded(file.fileId)" class="mt-3 pt-3 border-t border-border space-y-4">
              <!-- Tags -->
              <div>
                <label class="block text-xs font-medium text-muted-foreground mb-1.5">Staged Tags</label>

                <!-- No tags yet: show the add control so a file is never a dead end -->
                <p v-if="file.tags.length === 0" class="text-sm text-muted-foreground italic mb-2">
                  No staged tags for this file
                </p>

                <div v-else class="flex flex-wrap gap-1.5">
                  <span
                    v-for="tag in file.tags"
                    :key="tag.id"
                    class="group inline-flex items-center gap-1 pl-2.5 pr-1.5 py-0.5 rounded-full text-xs font-medium bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300"
                  >
                    <!-- Inline rename -->
                    <input
                      v-if="editingTagId === tag.id"
                      v-model="editingTagText"
                      @keyup.enter="saveEditingTag(file.fileId, tag.id)"
                      @keyup.escape="cancelEditingTag"
                      class="w-32 px-1.5 py-0.5 text-xs rounded border border-input bg-background text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
                      placeholder="Tag name"
                    />
                    <template v-else>{{ tag.name }}</template>

                    <!-- Per-tag actions -->
                    <template v-if="editingTagId !== tag.id">
                      <button
                        @click.stop="startEditingTag(tag)"
                        class="inline-flex h-4 w-4 items-center justify-center rounded-full hover:bg-blue-200 dark:hover:bg-blue-800/60 focus-visible:ring-1 focus-visible:ring-ring"
                        title="Rename tag"
                      >
                        <Pencil class="w-2.5 h-2.5" />
                      </button>
                      <button
                        @click.stop="removeTag(file.fileId, tag.id)"
                        class="inline-flex h-4 w-4 items-center justify-center rounded-full hover:bg-blue-200 dark:hover:bg-blue-800/60 focus-visible:ring-1 focus-visible:ring-ring"
                        title="Remove tag from this file"
                      >
                        <X class="w-2.5 h-2.5" />
                      </button>
                    </template>
                    <template v-else>
                      <button
                        @click.stop="saveEditingTag(file.fileId, tag.id)"
                        class="inline-flex h-4 w-4 items-center justify-center rounded-full hover:bg-blue-200 dark:hover:bg-blue-800/60"
                        title="Save tag name"
                      >
                        <Check class="w-2.5 h-2.5" />
                      </button>
                      <button
                        @click.stop="cancelEditingTag"
                        class="inline-flex h-4 w-4 items-center justify-center rounded-full hover:bg-blue-200 dark:hover:bg-blue-800/60"
                        title="Cancel"
                      >
                        <X class="w-2.5 h-2.5" />
                      </button>
                    </template>
                  </span>
                </div>

                <!-- Add a tag to this file -->
                <div class="mt-2 flex items-center gap-2">
                  <template v-if="addingTagTo === file.fileId">
                    <input
                      v-model="newTagInput"
                      @keyup.enter="addTagToFile(file.fileId)"
                      @keyup.escape="addingTagTo = null; newTagInput = ''"
                      class="h-8 w-40 px-3 text-sm border border-input rounded-md bg-background text-foreground placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                      placeholder="New tag..."
                    />
                    <button
                      @click="addTagToFile(file.fileId)"
                      :disabled="!newTagInput.trim()"
                      class="inline-flex items-center gap-1 h-8 px-3 rounded-md text-sm font-medium transition-colors bg-primary text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-50"
                    >
                      <Plus class="w-3 h-3" />
                      Add
                    </button>
                    <button
                      @click="addingTagTo = null; newTagInput = ''"
                      class="inline-flex items-center h-8 px-3 rounded-md text-sm font-medium transition-colors hover:bg-accent"
                    >
                      Cancel
                    </button>
                  </template>
                  <button
                    v-else
                    @click="addingTagTo = file.fileId; newTagInput = ''"
                    class="inline-flex items-center gap-1 h-8 px-3 rounded-md text-sm font-medium transition-colors border border-input bg-background hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                  >
                    <Plus class="w-3 h-3" />
                    Add Tag
                  </button>
                </div>
              </div>

              <!-- Descriptions -->
              <div v-if="file.descriptions.length">
                <label class="block text-xs font-medium text-muted-foreground mb-1.5">Staged Descriptions</label>
                <div class="space-y-2">
                  <div v-for="desc in file.descriptions" :key="desc.id" class="group">
                    <div v-if="editingDescId !== desc.id" class="flex items-start gap-3">
                      <div class="flex-1 p-3 bg-muted rounded-md border border-border">
                        <p class="text-sm text-foreground whitespace-pre-wrap">{{ desc.description }}</p>
                      </div>
                      <div class="flex gap-1 flex-shrink-0">
                        <button
                          @click.stop="startEditingDesc(desc)"
                          class="inline-flex h-9 w-9 items-center justify-center rounded-md transition-colors text-muted-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                          title="Edit"
                        >
                          <Pencil class="w-4 h-4" />
                        </button>
                        <button
                          @click.stop="deleteDescription(file.fileId, desc.id)"
                          class="inline-flex h-9 w-9 items-center justify-center rounded-md transition-colors text-muted-foreground hover:bg-destructive/10 hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                          title="Delete"
                        >
                          <Trash2 class="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                    <div v-else class="flex flex-col gap-2">
                      <textarea
                        v-model="editingDescText"
                        rows="4"
                        class="w-full px-3 py-2 text-sm border border-input rounded-md bg-background text-foreground placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 resize-vertical"
                      />
                      <div class="flex gap-2">
                        <button
                          @click.stop="saveEditingDesc(file.fileId, desc.id)"
                          :disabled="!editingDescText.trim()"
                          class="inline-flex items-center gap-1 h-9 px-3 rounded-md text-sm font-medium transition-colors bg-primary text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-50"
                        >
                          <Save class="w-3 h-3" />
                          Save
                        </button>
                        <button
                          @click.stop="cancelEditingDesc"
                          class="inline-flex items-center gap-1 h-9 px-3 rounded-md text-sm font-medium transition-colors hover:bg-accent"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <!-- Captions -->
              <div v-if="file.captions.length">
                <label class="block text-xs font-medium text-muted-foreground mb-1.5">Staged Captions</label>
                <div class="space-y-2">
                  <div v-for="cap in file.captions" :key="cap.id" class="group">
                    <div v-if="editingCapId !== cap.id" class="flex items-start gap-3">
                      <div class="flex-1 p-3 bg-muted rounded-md border border-border">
                        <p class="text-sm font-medium text-foreground">{{ cap.caption }}</p>
                        <p class="mt-1 text-xs text-muted-foreground">
                          AI-generated · becomes a file-level default on push
                        </p>
                      </div>
                      <div class="flex gap-1 flex-shrink-0">
                        <button
                          @click.stop="startEditingCaption(cap)"
                          class="inline-flex h-9 w-9 items-center justify-center rounded-md transition-colors text-muted-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                          title="Edit"
                        >
                          <Pencil class="w-4 h-4" />
                        </button>
                        <button
                          @click.stop="deleteCaption(file.fileId, cap.id)"
                          class="inline-flex h-9 w-9 items-center justify-center rounded-md transition-colors text-muted-foreground hover:bg-destructive/10 hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                          title="Delete"
                        >
                          <Trash2 class="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                    <div v-else class="flex flex-col gap-2">
                      <input
                        v-model="editingCapText"
                        type="text"
                        class="w-full px-3 py-2 text-sm border border-input rounded-md bg-background text-foreground placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                        placeholder="Caption / title"
                      />
                      <div class="flex gap-2">
                        <button
                          @click.stop="saveEditingCaption(file.fileId, cap.id)"
                          :disabled="!editingCapText.trim()"
                          class="inline-flex items-center gap-1 h-9 px-3 rounded-md text-sm font-medium transition-colors bg-primary text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-50"
                        >
                          <Save class="w-3 h-3" />
                          Save
                        </button>
                        <button
                          @click.stop="cancelEditingCaption"
                          class="inline-flex items-center gap-1 h-9 px-3 rounded-md text-sm font-medium transition-colors hover:bg-accent"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>

  <!-- Delete Confirmation Dialog -->
  <div
    v-if="showDeleteConfirm"
    class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-background/80 backdrop-blur-sm"
    @click.self="cancelDelete"
  >
    <div class="bg-card border border-border rounded-xl shadow-xl max-w-md w-full p-6">
      <h3 class="text-lg font-semibold text-foreground mb-2">Delete Staged Data</h3>
      <p class="text-sm text-muted-foreground mb-4">
        Remove staged
        <span v-if="deleteTargetFileIds.length > 1">{{ deleteTargetFileIds.length }} files</span>
        <span v-else>1 file</span>? Staged rows are deleted; generated production data is untouched.
      </p>

      <!-- Delete Type Selection -->
      <div class="mb-4">
        <label class="block text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2">Delete:</label>
        <div class="flex gap-2 flex-wrap">
          <button
            v-for="option in deleteTypeOptions"
            :key="option.id"
            @click="deleteType = option.id"
            :class="deleteType === option.id
              ? 'bg-destructive text-destructive-foreground border-destructive'
              : 'bg-background text-foreground border-input hover:bg-accent'"
            class="flex-1 min-w-[7rem] h-9 px-3 rounded-md text-sm font-medium border transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            {{ option.label }}
          </button>
        </div>
      </div>

      <div class="flex gap-2 justify-end border-t border-border pt-4">
        <button
          @click="cancelDelete"
          :disabled="deleting"
          class="inline-flex items-center h-9 px-3 rounded-md text-sm font-medium transition-colors border border-input bg-background hover:bg-accent disabled:pointer-events-none disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          Cancel
        </button>
        <button
          @click="confirmDelete"
          :disabled="deleting"
          class="inline-flex items-center gap-2 h-9 px-3 rounded-md text-sm font-medium transition-colors bg-destructive text-destructive-foreground hover:bg-destructive/90 disabled:pointer-events-none disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          <Loader2 v-if="deleting" class="w-4 h-4 animate-spin" />
          <span v-else>Delete</span>
        </button>
      </div>
    </div>
  </div>
</template>
