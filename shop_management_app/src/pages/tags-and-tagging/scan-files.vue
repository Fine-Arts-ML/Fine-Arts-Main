<script setup lang="ts">
import { onMounted, computed, ref } from 'vue'
import { useAuth } from '~/composables/useAuth'
import { useTagPipeline } from '~/composables/useTagPipeline'
import FileBrowserTree from '~/components/FileBrowserTree.vue'
import type { FileFilter as TreeFileFilter } from '~/components/FileBrowserTree.vue'
import {
  Image as ImageIcon,
  CheckSquare, Square, CheckCircle, Filter, FileSearch,
} from 'lucide-vue-next'

const { isAdmin, isAuthenticated } = useAuth()
const {
  selectedFileIds,
  setSelectedFiles,
} = useTagPipeline()

definePageMeta({
  middleware: 'tags-pipeline',
})

useHead({
  title: 'Select Files - Tags & Descriptions',
})

// Types
interface FileInfo {
  file_id: string
  file_name: string
  file_path: string
  file_size: number
  mime_type: string
  last_modified: string | null
  is_directory: boolean
  existing_tags: Array<{ id: number; name: string; color: string }>
  is_tagged: boolean
  tag_count: number
  preview_url?: string
}

// State
const scanResults = ref<FileInfo[]>([])
const isScanning = ref(false)

/**
 * THE SELECTION IS TAKEN FROM THE TREE, NOT RE-DERIVED.
 *
 * This page used to re-scan every selected file's PARENT FOLDER and then keep the
 * rows whose `file_path` appeared in the selected set:
 *
 *   const allFiles = await performScan(folderPaths, userId)
 *   const filtered = allFiles.filter(f => selectedPaths.has(f.file_path))
 *
 * Two faults stacked, and the second one is the one that produced the alert.
 *
 * 1. The tree's paths are INTERNAL (`files/Bre/Artwork/...`) while
 *    `scan-directory` expects FRONTEND paths (`/Tom/Bre/Artwork/...`) and converts
 *    them. Feeding it an internal path made `convertToFrontendPath()` strip a
 *    segment that was not there, so the scan looked in the wrong place.
 * 2. Whatever came back was compared against the INTERNAL path set, so **nothing
 *    ever matched** — the filter emptied the list and the page reported
 *    "No files found in the selected paths" for a selection that was right there
 *    on screen.
 *
 * The fix is not to fix the comparison. `FileBrowserTree` loads the whole tree in
 * ONE response that already contains fileid, name, size, mtime, mime type and the
 * coverage booleans — everything the pipeline needs. Re-fetching it per folder was
 * 71 round-trips' worth of work to arrive at a worse answer, and it is the same
 * "re-derive what you already have" pattern that caused the per-directory request
 * storm §8.3 of the findings document records.
 *
 * So: the tree emits the selected FILES, and this page passes them through.
 */
const selectedItems = ref<FileInfo[]>([])

function handleSelectedItemsUpdate(items: any[]) {
  selectedItems.value = items as FileInfo[]
  console.log('[scan-files] Selected items updated:', items.length)
}

async function handleProceed() {
  if (selectedItems.value.length === 0) {
    alert('Please select files or folders first.')
    return
  }

  isScanning.value = true
  try {
    scanResults.value = selectedItems.value
    setSelectedFiles(selectedItems.value)
    console.log('[scan-files] Proceed: passing', selectedItems.value.length, 'selected files to the generator')
  } catch (error: any) {
    console.error('[scan-files] Proceed: failed:', error)
    alert(`Could not continue: ${error.message || 'Unknown error'}`)
    return
  } finally {
    isScanning.value = false
  }

  // Navigate to the tags page
  console.log('[scan-files] Proceed: Navigating to tags page with', selectedFileIds.value.length, 'files')
  navigateTo('/tags-and-tagging/tags')
}
</script>

<template>
  <!-- p-6 matches the other pages and App Settings; the header is the shared
       PageHeader so all four pages titrate identically. h-full + min-h-0 keep the
       tree's internal scrolling intact now that padding is added around it. -->
  <div class="p-6 space-y-6 flex flex-col h-full">
    <!-- Page header — shared component, matches App Settings + DESIGN_PLAN §4.2 -->
    <PageHeader
      title="Scan Files"
      description="Choose folders and files from the tree below. Only folders configured by your administrator are available."
      :icon="FileSearch"
      class="flex-shrink-0"
    />

    <!-- File Browser Tree -->
    <div class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 overflow-hidden flex flex-col flex-1 min-h-0">
      <div class="p-4 flex-1 min-h-0">
        <FileBrowserTree
          :accessible-folders="[]"
          @update:selected-items="handleSelectedItemsUpdate"
          @proceed="handleProceed"
        />
      </div>
    </div>

  </div>
</template>
