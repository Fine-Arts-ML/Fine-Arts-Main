<script setup lang="ts">
import { computed, ref, watch, reactive, onMounted, onBeforeUnmount } from 'vue'
import { useAuth } from '~/composables/useAuth'
import { useTagPipeline, type FileInfo as PipelineFileInfo } from '~/composables/useTagPipeline'
import { useGeneratorOptions, type PipelineKind } from '~/composables/useGeneratorOptions'
import { useGeneratorJob } from '~/composables/useGeneratorJob'
import { useImagePreview } from '~/composables/useImagePreview'
import ImagePreviewModal from '~/components/ImagePreviewModal.vue'
import PipelineOptionsCard from '~/components/tags-and-tagging/PipelineOptionsCard.vue'
import { ChevronDown, ChevronUp, Sparkles, Loader2, ArrowLeft, ArrowRight, Settings2, X, XCircle, Play, Tag, AlignLeft, Quote, Upload, ServerCrash } from 'lucide-vue-next'

const { isAdmin, user: authUser } = useAuth()

/** Stable per-user key, used to namespace the remembered job id. */
const userKey = computed(() => (authUser.value ? String(authUser.value.id) : ''))
// NOTE: the `generated*` Maps and their setters are deliberately NOT destructured
// any more. Generated output now lives in the SERVER-SIDE job (see
// `useGeneratorJob` below), so writing to browser-side Maps would create two
// sources of truth that drift — the exact pattern this document keeps recording.
const {
  selectedFileIds,
  selectedFiles,
  /**
   * Used by `restoreActiveJob()` to write a restored job's selection back into the
   * pipeline, so the Generator, Review and Manager pages all see the same list
   * after a refresh or a re-login.
   */
  setSelectedFiles,
  removeFileId,
  clearSelection,
} = useTagPipeline()

// Server-side generation. The run now lives in the Nitro process and each
// completed file is written to the job file on the volume, so navigating away,
// logging out or closing the tab no longer destroys the work.
//
// This page is a VIEWER of that job, not its driver. See
// src/composables/useGeneratorJob.ts.
const {
  job: activeJob,
  results: jobResults,
  running: jobRunning,
  durable: jobDurable,
  error: jobError,
  loading: jobLoading,
  total: jobTotal,
  processed: jobProcessed,
  succeeded: jobSucceeded,
  failed: jobFailed,
  isLive,
  resultFor,
  attach,
  start,
  /** Open the live progress stream. Needed explicitly after `start()`. */
  subscribe,
  unsubscribe: unsubscribeJob,
  stop: stopJob,
  stage: stageJob,
  /**
   * Delete the job AND its results — on the volume, not just in the page.
   * Used by "Clear All"; see `clearAllFiles()`.
   */
  destroy: destroyJob,
  listRecent,
} = useGeneratorJob()

definePageMeta({
  middleware: 'tags-pipeline',
})

useHead({
  title: 'Tags & Descriptions - Tags & Tagging',
})

/**
 * A picture on this page.
 *
 * RE-EXPORTED FROM `useTagPipeline` rather than redeclared. The page used to keep
 * its own copy of this interface, and the two had already drifted — the page's
 * version was missing `file_size` and `last_modified`, which is exactly what a
 * restored job needs in order to rebuild its rows. One definition, one shape.
 *
 * The composable's `FileInfo` now carries those two fields (see below), so the
 * page can hand a rebuilt list straight back to `setSelectedFiles()`.
 */
type FileInfo = PipelineFileInfo

// Generation modes. 'both' keeps its historical meaning (tags + descriptions);
// 'all' means tags + descriptions + captions.
type GenerationMode = 'tags' | 'descriptions' | 'captions' | 'both' | 'all'

// State
const scanResults = ref<FileInfo[]>([])
const isGenerating = ref(false)

// Per-pipeline generation options (tags / descriptions / captions).
// Bounds and defaults come from the server so the sliders and the endpoint
// clamps can never disagree; values persist for the browser session.
const {
  profiles,
  options: pipelineOptions,
  activeTab,
  cardExpanded,
  PIPELINE_TABS,
  loadProfiles,
  updateOption,
  resetPipeline,
  isCustomized,
} = useGeneratorOptions()

const PIPELINE_ICONS: Record<PipelineKind, any> = {
  tags: Tag,
  descriptions: AlignLeft,
  captions: Quote,
}

const activeProfile = computed(() => profiles.value[activeTab.value])
const activeOptions = computed(() => pipelineOptions.value[activeTab.value])

// Built-in GUIDANCE per pipeline, used as the textarea placeholder, plus the
// output-format note the server always enforces. Fetched from the server on mount
// so the client never keeps a second copy of a prompt.
const guidancePrompts = ref<Record<PipelineKind, string>>({
  tags: '',
  descriptions: '',
  captions: '',
})

const formatNotes = ref<Record<PipelineKind, string>>({
  tags: '',
  descriptions: '',
  captions: '',
})

const activePlaceholder = computed(() => guidancePrompts.value[activeTab.value])
const activeFormatNote = computed(() => formatNotes.value[activeTab.value])

const activeFileTab = ref(0)
const splitButtons = ref<Record<string, boolean>>({})
const generatingFiles = reactive<Record<string, boolean>>({})

// Lazy loading state for file list
const visibleCount = ref(20) // Show 20 files initially
const sentinelRef = ref<HTMLElement | null>(null)
const isObserving = ref(false)

// Expansion state for review data rows (tags, descriptions)
const expandedFiles = ref<Set<string>>(new Set())

// Toggle file row expansion in review section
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

// Image preview
const { open: openPreview, close: closePreview, navigate: navigatePreview, state: previewState } = useImagePreview()

// Track which specific pill is generating for each file
const generatingPill = ref<Record<string, 'tags' | 'description' | 'caption' | null>>({})

// ========== Staging State ==========
// Staging state: track which files have tags/descriptions/captions staged for persistence
const stagedTags = ref<Set<string>>(new Set())
const stagedDescriptions = ref<Set<string>>(new Set())
const stagedCaptions = ref<Set<string>>(new Set())
const isStaging = ref(false)

// Computed staging counts
const stagedTagsCount = computed(() => stagedTags.value.size)
const stagedDescriptionsCount = computed(() => stagedDescriptions.value.size)
const stagedCaptionsCount = computed(() => stagedCaptions.value.size)
const hasStagedItems = computed(() =>
  stagedTags.value.size > 0 || stagedDescriptions.value.size > 0 || stagedCaptions.value.size > 0
)

// Helper to check if a file is currently being generated
function isFileGenerating(fileId: string): boolean {
  return !!generatingFiles[fileId]
}

// Helper to check which pill is generating
function isPillGenerating(fileId: string, pillType: 'tags' | 'description' | 'caption'): boolean {
  return generatingPill.value[fileId] === pillType
}

// Helper to check if any pill is generating for a file (tags OR description)
function isAnyPillGenerating(fileId: string): boolean {
  return !!generatingPill.value[fileId]
}

/**
 * The three "does this file have X" predicates now read the SERVER-SIDE job.
 *
 * They used to read the `useTagPipeline()` Maps, which live in browser memory.
 * That is why a refresh lost everything: the answers only existed in the tab
 * that asked for them. `jobResults` is keyed by file id and refilled by
 * `attach()` / the SSE stream, so it survives a reload and a logout.
 */
function fileHasTags(fileId: string | number): boolean {
  return (resultFor(fileId)?.tags?.length ?? 0) > 0
}

function fileHasDesc(fileId: string | number): boolean {
  return !!resultFor(fileId)?.description
}

function fileHasCaption(fileId: string | number): boolean {
  return !!resultFor(fileId)?.caption
}

/** Tags for one file, shaped the way the card template expects them. */
function tagsForFile(fileId: string | number): Array<{ id: number; name: string; num_files: number }> {
  const tags = resultFor(fileId)?.tags
  if (!tags?.length) return []
  const base = Number(fileId)
  return tags.map((name, index) => ({ id: base + index, name, num_files: 0 }))
}

/** Description for one file, as the card template renders it. */
function descriptionForFile(fileId: string | number): string {
  return resultFor(fileId)?.description ?? ''
}

/** Caption for one file, as the card template renders it. */
function captionForFile(fileId: string | number): string {
  return resultFor(fileId)?.caption ?? ''
}

// Get 64x64 preview URL for a file
function getPreviewUrl(fileId: string, mimeType?: string): string | null {
  if (!mimeType || !mimeType.startsWith('image/')) return null
  return `/api/files/preview-proxy/${fileId}?x=64&y=64`
}

// Open full-size preview modal
function openFullPreview(file: FileInfo) {
  const previewUrl = getPreviewUrl(file.file_id, file.mime_type)
  if (previewUrl) {
    openPreview({ fileId: Number(file.file_id), filename: file.file_name, previewUrl: previewUrl.replace('x=64&y=64', 'x=1080&y=1080') })
  }
}

// Check if file is an image
function isImage(mimeType: string): boolean {
  return mimeType.startsWith('image/')
}

// Remove a file from the selection list
function removeFileFromSelection(fileId: string): void {
  removeFileId(fileId)
  // Remove the file from the VIEW only. The server-side job keeps its result:
  // deleting it here would discard output that has already been paid for, and
  // the operator may still want to stage it.
  // Clean up staging state
  stagedTags.value.delete(fileId)
  stagedDescriptions.value.delete(fileId)
  stagedCaptions.value.delete(fileId)
  // Clean up UI state
  expandedFiles.value.delete(fileId)
  const genKey = fileId as unknown as keyof typeof generatingFiles
  delete generatingFiles[genKey]
  const genPillKey = fileId as unknown as keyof typeof generatingPill.value
  generatingPill.value[genPillKey as keyof typeof generatingPill.value] = null
  delete splitButtons.value[fileId]
}

/**
 * Clear the selection AND the generated output.
 *
 * WHY THIS IS ASYNC NOW
 * --------------------
 * It used to be a synchronous wipe of the browser-side Maps, and that was
 * sufficient while the results lived nowhere else. They now live in a job file on
 * the volume, so clearing the page left the FILE behind — and a refresh restored
 * every caption, description and tag the operator had just cleared.
 *
 * `destroyJob()` deletes the job record, which is what actually removes the
 * generated output. The local clears still happen first and unconditionally, so
 * the UI empties immediately even if the delete fails; a failure is then reported
 * through `jobError` rather than swallowed.
 *
 * A RUNNING job is refused by the server (409) rather than deleted from under the
 * worker — which would orphan it and lose the run with no explanation. The
 * operator must stop it first, and the error says exactly that.
 */
async function clearAllFiles(): Promise<void> {
  clearSelection()
  stagedTags.value.clear()
  stagedDescriptions.value.clear()
  stagedCaptions.value.clear()
  expandedFiles.value.clear()
  Object.keys(generatingFiles).forEach(key => delete generatingFiles[key])
  Object.keys(generatingPill.value).forEach(key => generatingPill.value[key] = null)
  Object.keys(splitButtons.value).forEach(key => delete splitButtons.value[key])

  // Forget the pointer FIRST: if the delete is refused because the job is running,
  // the page must not come back to it on the next mount and look "uncleared".
  rememberJobId(null)
  generationProgress.value = null

  await destroyJob()
}

/**
 * Check if a generated tag is a duplicate of an existing tag (case-insensitive).
 *
 * `color` is NOT part of the comparison and is deliberately absent from the
 * parameter: `useTagPipeline.FileInfo.existing_tags` carries `{ id, name }` only,
 * and requiring `color` here made the two shapes incompatible — which is what the
 * template's `isDuplicateTag(tag.name, file.existing_tags)` calls tripped over.
 * A duplicate is a duplicate of the NAME; nothing else is consulted.
 */
function isDuplicateTag(generatedTag: string, existingTags: Array<{ id: number; name: string }>): boolean {
  const lowerGenerated = generatedTag.toLowerCase().trim()
  return existingTags.some(existing => existing.name.toLowerCase().trim() === lowerGenerated)
}

// ========== Staging Helper Functions ==========
function isTagStaged(fileId: string): boolean {
  return stagedTags.value.has(fileId)
}

function isDescriptionStaged(fileId: string): boolean {
  return stagedDescriptions.value.has(fileId)
}

function isCaptionStaged(fileId: string): boolean {
  return stagedCaptions.value.has(fileId)
}

/**
 * Staging now goes through the JOB, not through a hand-built payload.
 *
 * The old path assembled `{ tags, descriptions, captions }` objects here from
 * the browser's Maps and POSTed them to `staging/push`. That only worked while
 * the Maps were populated in this tab — which is the same reason a refresh lost
 * the run.
 *
 * `POST /api/settings/rag-index/generator-jobs/:id/push` reads the results from
 * the job file on the server and writes them into the SAME staging tables, so
 * the destination is unchanged and the operator still decides when it happens.
 */
async function stageCurrentSelection(): Promise<boolean> {
  if (!activeJob.value) return false
  const result = await stageJob()
  if (!result) return false

  // Mirror the server's view into the local staging sets, so the badges stay
  // accurate without a second round trip per file.
  for (const file of selectedFilesList.value) {
    const fileId = file.file_id
    if (fileHasTags(fileId)) stagedTags.value.add(fileId)
    if (fileHasDesc(fileId)) stagedDescriptions.value.add(fileId)
    if (fileHasCaption(fileId)) stagedCaptions.value.add(fileId)
  }
  return true
}

async function stageTags(fileId: string): Promise<void> {
  const success = await stageCurrentSelection()
  if (success) {
    stagedTags.value.add(fileId)
    console.log('[STAGE] Staged tags for file:', fileId)
  }
}

async function stageDescription(fileId: string): Promise<void> {
  const success = await stageCurrentSelection()
  if (success) {
    stagedDescriptions.value.add(fileId)
    console.log('[STAGE] Staged description for file:', fileId)
  }
}

async function stageCaption(fileId: string): Promise<void> {
  const success = await stageCurrentSelection()
  if (success) {
    stagedCaptions.value.add(fileId)
    console.log('[STAGE] Staged caption for file:', fileId)
  }
}

function unstageTags(fileId: string): void {
  stagedTags.value.delete(fileId)
}

function unstageDescription(fileId: string): void {
  stagedDescriptions.value.delete(fileId)
}

function unstageCaption(fileId: string): void {
  stagedCaptions.value.delete(fileId)
}

// Bulk staging functions
async function stageAllTags(): Promise<void> {
  if (isStaging.value) return
  isStaging.value = true
  try {
    const success = await stageCurrentSelection()
    if (success) {
      for (const file of selectedFilesList.value) {
        if (fileHasTags(file.file_id)) {
          stagedTags.value.add(file.file_id)
        }
      }
      console.log('[STAGE] Staged all tags:', stagedTags.value.size, 'files')
    }
  } finally {
    isStaging.value = false
  }
}

async function stageAllDescriptions(): Promise<void> {
  if (isStaging.value) return
  isStaging.value = true
  try {
    const success = await stageCurrentSelection()
    if (success) {
      for (const file of selectedFilesList.value) {
        if (fileHasDesc(file.file_id)) {
          stagedDescriptions.value.add(file.file_id)
        }
      }
      console.log('[STAGE] Staged all descriptions:', stagedDescriptions.value.size, 'files')
    }
  } finally {
    isStaging.value = false
  }
}

async function stageAllCaptions(): Promise<void> {
  if (isStaging.value) return
  isStaging.value = true
  try {
    const success = await stageCurrentSelection()
    if (success) {
      for (const file of selectedFilesList.value) {
        if (fileHasCaption(file.file_id)) {
          stagedCaptions.value.add(file.file_id)
        }
      }
      console.log('[STAGE] Staged all captions:', stagedCaptions.value.size, 'files')
    }
  } finally {
    isStaging.value = false
  }
}

async function stageAll(): Promise<void> {
  if (isStaging.value) return
  isStaging.value = true
  try {
    const success = await stageCurrentSelection()
    if (success) {
      for (const file of selectedFilesList.value) {
        if (fileHasTags(file.file_id)) {
          stagedTags.value.add(file.file_id)
        }
        if (fileHasDesc(file.file_id)) {
          stagedDescriptions.value.add(file.file_id)
        }
        if (fileHasCaption(file.file_id)) {
          stagedCaptions.value.add(file.file_id)
        }
      }
      console.log('[STAGE] Staged all:', stagedTags.value.size, 'tags,', stagedDescriptions.value.size, 'descriptions,', stagedCaptions.value.size, 'captions')
    }
  } finally {
    isStaging.value = false
  }
}

function clearStaging(): void {
  stagedTags.value.clear()
  stagedDescriptions.value.clear()
}

// Generation progress state
const generationMode = ref<GenerationMode>('both')
const generationProgress = ref<{ current: number; total: number } | null>(null)
const isAborting = ref(false)
const abortController = ref<AbortController | null>(null)

async function loadDefaultPrompts(): Promise<void> {
  try {
    const data: any = await $fetch('/api/settings/rag-index/generation-defaults')
    // The EDITABLE guidance is the placeholder; the full prompt is not editable.
    if (data?.guidancePrompts) guidancePrompts.value = data.guidancePrompts
    if (data?.outputFormatNotes) formatNotes.value = data.outputFormatNotes
  } catch (error) {
    console.warn('[tags.vue] Could not load default prompts for placeholders:', error)
  }
}

/**
 * The job id this page is showing, remembered across a reload.
 *
 * Stored in `sessionStorage` (per tab) rather than in a ref, because the whole
 * point is that the run outlives the page: without this, a refresh would lose
 * the POINTER to a job whose results are safely on the server.
 *
 * Keyed by USER, not just by tab. `sessionStorage` survives a logout in the same
 * tab, so without the user id a second operator logging into the same tab would
 * be shown the first operator's job — and the server would 404 it, because jobs
 * are owned per user.
 */
function activeJobKey(): string {
  return `generator.activeJobId.${userKey.value || 'anonymous'}`
}

function rememberedJobId(): string | null {
  if (typeof window === 'undefined') return null
  try {
    return window.sessionStorage.getItem(activeJobKey())
  } catch {
    return null
  }
}

function rememberJobId(jobId: string | null): void {
  if (typeof window === 'undefined') return
  try {
    if (jobId) window.sessionStorage.setItem(activeJobKey(), jobId)
    else window.sessionStorage.removeItem(activeJobKey())
  } catch {
    // Private browsing / storage disabled. The run still happens; the page just
    // cannot re-find it after a reload.
  }
}

/**
 * Restore the job this tab was showing, if any.
 *
 * Called on mount. This is what makes "I logged out and came back" work: the
 * results are read back from the job file, not from browser memory.
 *
 * The job's stored SELECTION is written back into `useTagPipeline`, because that
 * composable is the pipeline's single source of truth and every other page reads
 * it. Without this the results would come back with no rows to render against —
 * the "generator page returns empty" symptom.
 */
async function restoreActiveJob(): Promise<void> {
  const jobId = rememberedJobId()
  if (!jobId) return

  const restored = await attach(jobId)
  if (!restored) {
    // Gone or never existed. Forget it so the page does not keep pointing at
    // something the server has no record of.
    rememberJobId(null)
    return
  }

  // Rebuild the selection from the job. `selectedFilesList` already falls back to
  // the job when the in-memory selection is empty, so this is what makes the
  // Scan Files → Generator hand-off survive a reload; writing it back also means
  // the Review and Manager pages see the same list.
  const restoredFiles = jobFiles.value
  if (restoredFiles.length > 0 && (!selectedFiles.value || selectedFiles.value.length === 0)) {
    setSelectedFiles(restoredFiles)
  }
}

// Single mount hook: pipeline profiles (bounds/defaults) + prompts + any running job
onMounted(async () => {
  await Promise.all([loadProfiles(), loadDefaultPrompts()])
  await restoreActiveJob()
})

// Close the stream when leaving the page. The RUN is unaffected — this only
// stops this tab from listening. That distinction is the entire feature.
onBeforeUnmount(() => {
  unsubscribeJob()
})

/**
 * The files this page is working on.
 *
 * TWO SOURCES, IN THIS ORDER:
 *
 *   1. `useTagPipeline().selectedFiles` — the live selection, carried in from the
 *      Scan Files page. This is the normal case.
 *   2. The RESTORED JOB's own file list — used when the in-memory selection is
 *      gone, which is every refresh and every re-login.
 *
 * WHY THE SECOND SOURCE IS NEEDED
 * ------------------------------
 * `selectedFiles` lives in Nuxt `useState`, i.e. browser memory. A refresh empties
 * it, and the page rendered NOTHING even though the job and its results were
 * safely on the server. The user's report — "the generator page returns empty" —
 * was exactly this: the results came back, but there were no rows to attach them
 * to.
 *
 * The job now stores the selection's metadata (`JobFileMeta`), so the rows can be
 * rebuilt from the job alone. `setSelectedFiles()` writes the rebuilt list back
 * into the composable, so the rest of the pipeline keeps working unchanged.
 */
const selectedFilesList = computed<FileInfo[]>(() => {
  const fromPipeline = selectedFiles.value
  if (fromPipeline && fromPipeline.length > 0) {
    return fromPipeline as FileInfo[]
  }

  // Fall back to the restored job. `jobFiles` is populated by `restoreActiveJob()`
  // from the job's stored selection, or from the results themselves when a job was
  // created before the selection was stored.
  return jobFiles.value
})

/**
 * The job's file list, in the shape the page renders.
 *
 * Prefers the stored selection (`job.files`), because that is the operator's
 * selection verbatim. Falls back to the results, which carry their own metadata
 * for jobs created before the selection was stored — a file that FAILED may still
 * have a result row worth showing, with its error.
 */
const jobFiles = computed<FileInfo[]>(() => {
  const stored = activeJob.value?.files
  if (stored && stored.length > 0) {
    return stored.map(toFileInfo)
  }

  const fromResults = Object.values(jobResults.value)
  return fromResults.map((result) =>
    toFileInfo({
      fileId: result.fileId,
      fileName: result.fileName,
      filePath: result.filePath,
      fileSize: result.fileSize,
      mimeType: result.mimeType,
      lastModified: result.lastModified,
    })
  )
})

/** `JobFileMeta` → the page's `FileInfo`. Absent fields degrade, never throw. */
function toFileInfo(meta: {
  fileId: string
  fileName?: string
  filePath?: string
  fileSize?: number
  mimeType?: string
  lastModified?: string | null
}): FileInfo {
  return {
    file_id: meta.fileId,
    file_name: meta.fileName || meta.fileId,
    file_path: meta.filePath || '',
    file_size: meta.fileSize ?? 0,
    mime_type: meta.mimeType || '',
    last_modified: meta.lastModified ?? null,
    // A restored row is a picture, never a directory, and the tag list is not
    // stored on the job (see `SelectedFileItem` in FileBrowserTree) — the
    // generator page renders "Original Tags" only when it is non-empty, so this
    // degrades to "not shown" rather than to a wrong answer.
    is_directory: false,
    is_tagged: false,
    tag_count: 0,
    existing_tags: [],
  }
}

const hasSelectedFiles = computed(() => selectedFileIds.value.length > 0)

const activeFile = computed(() => {
  if (selectedFilesList.value.length === 0) return null
  return selectedFilesList.value[activeFileTab.value] || selectedFilesList.value[0]
})

const activeFileTags = computed(() => {
  if (!activeFile.value) return []
  return tagsForFile(activeFile.value.file_id)
})

const activeFileDescription = computed(() => {
  if (!activeFile.value) return ''
  return descriptionForFile(activeFile.value.file_id)
})

const activeFileExistingTags = computed(() => {
  if (!activeFile.value) return []
  return activeFile.value.existing_tags?.map((t: any) => t.name) || []
})

const totalFiles = computed(() => selectedFilesList.value.length)

const hasGeneratedForActiveFile = computed(() => {
  if (!activeFile.value) return false
  return hasGeneratedForFile(activeFile.value.file_id)
})

/**
 * Progress comes from the SERVER's job now, not from a client-side counter.
 *
 * `jobProcessed` counts files whose results have arrived, so the bar reflects
 * what actually completed — including work done while this tab was closed.
 */
const progressPercentage = computed(() => {
  const total = jobTotal.value || activeJob.value?.fileIds.length || 0
  if (!total) return 0
  return Math.min(100, Math.round((jobProcessed.value / total) * 100))
})

/**
 * True when NOTHING has been generated in any of the three pipelines.
 * Gates the "Next" button. It used to check `generatedTags` alone, so an operator
 * who generated only captions (or only descriptions) saw the button greyed out
 * despite having staged, reviewable output.
 */
const hasNothingGenerated = computed(() => jobProcessed.value === 0)

// Lazy loading: Get the subset of files to render based on visibleCount
const visibleFiles = computed(() => {
  return selectedFilesList.value.slice(0, visibleCount.value)
})

// Check if there are more files to load
const hasMoreFiles = computed(() => {
  return visibleCount.value < selectedFilesList.value.length
})

// Check if a specific file has generated tags, description or caption
function hasGeneratedForFile(fileId: string | number): boolean {
  const result = resultFor(fileId)
  if (!result) return false
  return Boolean(result.tags?.length || result.description || result.caption)
}

// True only when ALL THREE (tags, description, caption) have been generated.
// Used to pick the "fully generated" (green) UI state; anything less is
// "partially generated" (yellow) and offers a re-generate.
function hasGeneratedAll(fileId: string | number): boolean {
  return fileHasTags(fileId) && fileHasDesc(fileId) && fileHasCaption(fileId)
}

/**
 * Generation entry points.
 *
 * EVERY one of these now starts a SERVER-SIDE job and returns immediately. The
 * old implementations awaited one request per file from inside a browser loop,
 * so a refresh, a logout or a closed tab discarded the run and everything it
 * had produced. See `useGeneratorJob`.
 *
 * A single-file run still goes through the same endpoint (with one id), rather
 * than through `generate-tags-direct` &c: one code path means one place for the
 * abort, the persistence and the error handling to live.
 */
const modeToPipelines: Record<GenerationMode, 'tags' | 'descriptions' | 'captions' | 'both' | 'all'> = {
  tags: 'tags',
  descriptions: 'descriptions',
  captions: 'captions',
  both: 'both',
  all: 'all',
}

/** Per-pipeline options for the ACTIVE tab only — the job runs one pipeline set. */
function jobOptions(): Record<string, unknown> {
  const opts = activeOptions.value
  return {
    max_tags: opts.quantity,
    max_sentences: opts.quantity,
    max_chars: opts.quantity,
    temperature: opts.temperature,
    max_tokens: opts.maxTokens,
    thinking_enabled: opts.thinkingEnabled,
    custom_prompt: opts.customPrompt || undefined,
  }
}

async function generateForActiveFile(mode: GenerationMode) {
  if (!activeFile.value || isGenerating.value) return
  await startJobFor([activeFile.value], mode)
}

async function generateForAllFiles(mode: GenerationMode) {
  if (!hasSelectedFiles.value || isGenerating.value) return
  await startJobFor(selectedFilesList.value, mode)
}

/**
 * Start one job for the given files. Shared by the single- and bulk buttons.
 *
 * The FULL file records are sent, not just their ids. The job stores the metadata
 * alongside the ids, which is what lets this page rebuild its rows after a refresh
 * or a re-login — the results then carry their own names, paths and thumbnails,
 * and nothing has to be re-scanned. See `JobFileMeta` in `useGeneratorJob`.
 */
async function startJobFor(files: FileInfo[], mode: GenerationMode): Promise<void> {
  isGenerating.value = true
  isAborting.value = false

  const jobId = await start({
    fileIds: files.map((f) => f.file_id),
    files: files.map((f) => ({
      file_id: f.file_id,
      file_name: f.file_name,
      file_path: f.file_path,
      file_size: f.file_size,
      mime_type: f.mime_type,
      last_modified: f.last_modified ?? null,
    })),
    pipelines: modeToPipelines[mode],
    options: jobOptions(),
  })

  if (jobId) {
    // Remembered so a reload or a re-login can find the job again.
    rememberJobId(jobId)
    generationProgress.value = { current: 0, total: files.length }

    // OPEN THE STREAM. `start()` only resolves when the job EXISTS, so without
    // this the page would sit at 0/N until a manual refresh — the run was
    // happening on the server and nothing was listening for it.
    //
    // `start()` already calls `attach()`, which subscribes when the server says a
    // worker is alive; this is the belt-and-braces call for the case where the
    // worker finished between the POST and the GET.
    subscribe(jobId)
  } else {
    generationProgress.value = null
  }

  // `start()` resolves when the job EXISTS, not when it finishes. The run
  // continues on the server, so the page is free — which is the whole point.
  isGenerating.value = false
}

/**
 * Start a job for ONE file, one pipeline.
 *
 * The per-file pills used to POST to `generate-tags-direct` &c and await the
 * answer inside the browser. They now start a single-file job on the same
 * endpoint the bulk buttons use, so there is one code path for the run loop,
 * the persistence and the stop.
 *
 * `generatingPill` remains purely a local "this click is in flight" flag — the
 * server decides when the file is actually done.
 */
async function generateOneForFile(fileId: string, mode: 'tags' | 'descriptions' | 'captions') {
  if (jobRunning.value) return

  // The pill's own vocabulary is singular ('description' / 'caption'); the job's
  // is plural. Mapped rather than widened, so the two stay independently
  // correct instead of one being bent to fit the other.
  const pillMode: 'tags' | 'description' | 'caption' =
    mode === 'tags' ? 'tags' : mode === 'descriptions' ? 'description' : 'caption'

  // Send the full record, not just the id — see `startJobFor`. A file that is not
  // in the current selection (possible after a restore) still generates; the
  // metadata is simply absent and the row falls back to the id.
  const record = selectedFilesList.value.find((f) => f.file_id === fileId)

  generatingPill.value[fileId] = pillMode
  try {
    const jobId = await start({
      fileIds: [fileId],
      files: record
        ? [
            {
              file_id: record.file_id,
              file_name: record.file_name,
              file_path: record.file_path,
              file_size: record.file_size,
              mime_type: record.mime_type,
              last_modified: record.last_modified ?? null,
            },
          ]
        : undefined,
      pipelines: mode,
      options: jobOptions(),
    })
    if (jobId) {
      rememberJobId(jobId)
      await attach(jobId)
      subscribe(jobId)
    }
  } catch (error: any) {
    console.error(`Failed to start generation for ${fileId}:`, error)
  } finally {
    generatingPill.value[fileId] = null
    splitButtons.value[fileId] = false
  }
}

function generateTagsForFile(fileId: string) {
  return generateOneForFile(fileId, 'tags')
}

function generateDescriptionForFile(fileId: string) {
  return generateOneForFile(fileId, 'descriptions')
}

function generateCaptionForFile(fileId: string) {
  return generateOneForFile(fileId, 'captions')
}

/**
 * Stop the running job.
 *
 * The old version called `abortController.abort()` on a controller whose signal
 * was never passed to `$fetch`, so it had no effect on the request — the same
 * defect recorded for `useLinkedFiles`. The stop is a server call now.
 */
async function handleAbort() {
  isAborting.value = true
  await stopJob()
  isGenerating.value = false
  generationProgress.value = null
}

function formatDate(timestamp: number): string {
  return new Date(timestamp * 1000).toLocaleDateString()
}

// Lazy loading: Intersection Observer to load more files on scroll
function setupLazyLoadingObserver(): void {
  if (isObserving.value) return
  
  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting && visibleCount.value < selectedFilesList.value.length) {
          // Load next batch of 20 files
          visibleCount.value = Math.min(visibleCount.value + 20, selectedFilesList.value.length)
        }
      })
    },
    {
      root: null, // Use viewport as root
      rootMargin: '200px', // Start loading 200px before element is visible
      threshold: 0,
    }
  )
  
  if (sentinelRef.value) {
    observer.observe(sentinelRef.value)
    isObserving.value = true
  }
}

function cleanupLazyLoadingObserver(): void {
  isObserving.value = false
}

// Watch for changes to selectedFilesList to reset lazy loading state
watch(selectedFilesList, () => {
  visibleCount.value = 20
  cleanupLazyLoadingObserver()
  // Use nextTick to ensure DOM is updated before setting up observer
  setTimeout(() => setupLazyLoadingObserver(), 100)
}, { deep: false })
</script>

<template>
  <div class="p-6 space-y-6">
    <!-- Page header — shared component, matches App Settings + DESIGN_PLAN §4.2 -->
    <PageHeader
      title="Tags & Descriptions Generator"
      description="Select the pictures to process, then generate tags, descriptions and captions."
      :icon="Settings2"
    />

    <!-- Generation Options — one collapsible card, one tab per pipeline.
         Every tab renders the SAME component with that pipeline's profile, so the
         three control sets cannot drift apart (the divergence this page has hit
         before is documented in plans/APP-DOCUMENTATION-AND-FINDINGS.md). -->
    <div class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 overflow-hidden">
      <button @click="cardExpanded = !cardExpanded" class="w-full p-4 flex items-center justify-between bg-gradient-to-r from-purple-900/30 to-blue-900/20 dark:from-purple-900/40 dark:to-blue-900/30 hover:from-purple-900/40 hover:to-blue-900/30 transition-colors">
        <div class="flex items-center gap-2">
          <Settings2 class="w-5 h-5 text-purple-500 dark:text-purple-400" />
          <span class="font-medium text-gray-900 dark:text-gray-100">Generation Options</span>
          <span v-if="hasSelectedFiles" class="text-xs px-2 py-0.5 bg-purple-100 dark:bg-purple-900/50 text-purple-700 dark:text-purple-300 rounded-full">{{ totalFiles }} files selected</span>
        </div>
        <component :is="cardExpanded ? ChevronUp : ChevronDown" class="w-5 h-5 text-purple-500 dark:text-purple-400" />
      </button>

      <div v-if="cardExpanded" class="p-4 border-t border-gray-200 dark:border-gray-700 space-y-4">
        <!-- Model & server settings hint (rendered once, above the tabs) -->
        <div class="flex items-center justify-between gap-3 p-3 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 rounded-lg">
          <p class="text-xs text-blue-700 dark:text-blue-300">
            AI model and LLM server (address, port, API key) are configured globally in
            <NuxtLink to="/settings/app/ai" class="font-medium underline hover:text-blue-800 dark:hover:text-blue-200">App Settings → AI Settings</NuxtLink>.
            The options below override the defaults for this run only — each pipeline keeps its own settings.
          </p>
          <NuxtLink
            to="/settings/app/ai"
            class="flex-shrink-0 px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 flex items-center gap-1.5 transition-colors"
          >
            <Settings2 class="w-3 h-3" />
            AI Settings
          </NuxtLink>
        </div>

        <!-- Pipeline tabs — a "customized" dot marks tuned pipelines.
             overflow-x-auto so the strip stays usable on narrow screens. -->
        <div class="flex items-center gap-1 border-b border-gray-200 dark:border-gray-700 overflow-x-auto">
          <button
            v-for="tab in PIPELINE_TABS"
            :key="tab.id"
            @click="activeTab = tab.id"
            class="flex items-center gap-1.5 px-3 py-2 text-sm font-medium border-b-2 -mb-px transition-colors whitespace-nowrap flex-shrink-0"
            :class="activeTab === tab.id
              ? 'border-purple-500 text-purple-600 dark:text-purple-400'
              : 'border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'"
          >
            <component :is="PIPELINE_ICONS[tab.id]" class="w-4 h-4 flex-shrink-0" />
            {{ tab.label }}
            <span
              v-if="isCustomized(tab.id)"
              class="w-1.5 h-1.5 rounded-full bg-purple-500 flex-shrink-0"
              title="Settings differ from the defaults for this pipeline"
            />
          </button>
        </div>

        <!-- Active pipeline's options -->
        <PipelineOptionsCard
          :key="activeTab"
          :profile="activeProfile"
          :quantity="activeOptions.quantity"
          :temperature="activeOptions.temperature"
          :max-tokens="activeOptions.maxTokens"
          :thinking-enabled="activeOptions.thinkingEnabled"
          :custom-prompt="activeOptions.customPrompt"
          :placeholder-prompt="activePlaceholder"
          :format-note="activeFormatNote"
          :customized="isCustomized(activeTab)"
          @update:quantity="updateOption(activeTab, 'quantity', $event)"
          @update:temperature="updateOption(activeTab, 'temperature', $event)"
          @update:max-tokens="updateOption(activeTab, 'maxTokens', $event)"
          @update:thinking-enabled="updateOption(activeTab, 'thinkingEnabled', $event)"
          @update:custom-prompt="updateOption(activeTab, 'customPrompt', $event)"
          @reset="resetPipeline(activeTab)"
        />
      </div>
    </div>

    

    <!-- Files List (matching screenshot layout) -->
    <div v-if="selectedFilesList.length > 0" class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 overflow-hidden">

    <!-- Generation Mode Buttons & Progress Bar -->
    <div v-if="hasSelectedFiles" class="bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 overflow-hidden">
      <!-- Mode Selection Buttons.
           Shown whenever a job is NOT running — including while one is, because
           the run now outlives this page. The old condition hid the buttons for
           the whole duration of a batch, which was the only feedback the
           operator had that anything was happening. -->
      <div v-if="!jobRunning" class="p-4">
        <!-- Generate button with hover-reveal menu -->
        <div class="relative group">
          <!-- Main button - fades out on hover, replaced by menu -->
          <button
            class="generate-main-btn w-full px-4 py-2.5 rounded-lg font-medium text-sm transition-all flex items-center justify-center gap-2 bg-gradient-to-r from-purple-500 to-blue-500 text-white hover:from-purple-600 hover:to-blue-600 shadow-md"
          >
            <Sparkles class="w-4 h-4" />
            Generate ({{ totalFiles }})
          </button>
          
          <!-- Hover menu - fades in on hover, REPLACES the button in the same space -->
          <div class="hover-menu absolute inset-0 flex items-center gap-2 opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 z-10">
            <!-- Generate All (Tags + Descriptions + Captions) -->
            <button
              @click="generateForAllFiles('all')"
              :disabled="isGenerating || !hasSelectedFiles"
              class="flex-1 px-4 py-2.5 rounded-lg font-medium text-sm transition-all flex items-center justify-center gap-1.5 bg-gradient-to-r from-purple-500 to-blue-500 text-white hover:from-purple-600 hover:to-blue-600 disabled:opacity-50 disabled:cursor-not-allowed shadow-md"
            >
              <Sparkles class="w-4 h-4" />
              Generate All
            </button>

            <!-- Generate Tags Only -->
            <button
              @click="generateForAllFiles('tags')"
              :disabled="isGenerating || !hasSelectedFiles"
              class="flex-1 px-4 py-2.5 rounded-lg font-medium text-sm transition-all flex items-center justify-center gap-1.5 bg-blue-500 text-white hover:bg-blue-600 disabled:opacity-50 disabled:cursor-not-allowed shadow-md"
            >
              <Sparkles class="w-4 h-4" />
              Tags Only
            </button>

            <!-- Generate Descriptions Only -->
            <button
              @click="generateForAllFiles('descriptions')"
              :disabled="isGenerating || !hasSelectedFiles"
              class="flex-1 px-4 py-2.5 rounded-lg font-medium text-sm transition-all flex items-center justify-center gap-1.5 bg-purple-500 text-white hover:bg-purple-600 disabled:opacity-50 disabled:cursor-not-allowed shadow-md"
            >
              <Sparkles class="w-4 h-4" />
              Desc Only
            </button>

            <!-- Generate Captions Only -->
            <button
              @click="generateForAllFiles('captions')"
              :disabled="isGenerating || !hasSelectedFiles"
              class="flex-1 px-4 py-2.5 rounded-lg font-medium text-sm transition-all flex items-center justify-center gap-1.5 bg-teal-500 text-white hover:bg-teal-600 disabled:opacity-50 disabled:cursor-not-allowed shadow-md"
            >
              <Sparkles class="w-4 h-4" />
              Captions Only
            </button>
          </div>
        </div>
      </div>
      
      <!-- Progress Bar (shown while the server is running a job) -->
      <div v-else class="p-4">
        <div
          class="group relative h-10 rounded-lg overflow-hidden bg-gradient-to-r from-purple-500 to-blue-500 shadow-md cursor-pointer"
        >
          <!-- Background gradient (always visible) -->
          <div class="absolute inset-0 bg-gradient-to-r from-purple-500 to-blue-500"></div>
          
          <!-- Progress fill overlay -->
          <div
            class="absolute inset-0 bg-gradient-to-r from-purple-600 to-blue-600 transition-all duration-300"
            :style="{ width: generationProgress ? `${progressPercentage}%` : '0%' }"
          ></div>
          
          <!-- Animated shimmer overlay - flows left to right -->
          <div
            v-if="jobRunning"
            class="absolute inset-0 shimmer-overlay"
          ></div>
          
          <!-- Hover overlay - uses CSS group-hover for reliable hover detection -->
          <div class="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none">
            <button
              @click.stop="handleAbort"
              class="w-full h-full bg-red-500/90 text-white rounded-lg text-sm font-medium flex items-center justify-center gap-2 hover:bg-red-600 transition-colors cursor-pointer"
            >
              <XCircle class="w-4 h-4" />
              Abort Generation
            </button>
          </div>
          
          <!-- Progress text overlay (hidden when hovering) -->
          <Transition name="fade" mode="out-in">
            <div v-if="generationProgress && !isAborting" class="absolute inset-0 flex items-center justify-center group-hover:opacity-0 transition-opacity duration-200">
              <span class="text-xs font-medium text-white bg-black/30 px-2 py-0.5 rounded">
                {{ jobProcessed }} / {{ jobTotal || generationProgress.total }}
              </span>
            </div>
          </Transition>
        </div>
      </div>
    </div>

    <!-- ================= SERVER-SIDE RUN STATUS ================= -->
    <!-- The run lives in the server process and its results on the mounted
         volume, so this panel is the operator's window onto it. It stays
         accurate across a reload, a logout and a closed tab. -->
    <div
      v-if="activeJob"
      class="rounded-lg border overflow-hidden"
      :class="jobRunning
        ? 'bg-blue-50 dark:bg-blue-950/30 border-blue-200 dark:border-blue-900'
        : (activeJob.status === 'interrupted' || activeJob.status === 'failed')
          ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900'
          : 'bg-green-50 dark:bg-green-950/30 border-green-200 dark:border-green-900'"
    >
      <div class="p-4 space-y-3">
        <div class="flex items-center justify-between gap-3 flex-wrap">
          <div class="flex items-center gap-2">
            <Loader2 v-if="jobRunning" class="w-4 h-4 animate-spin text-blue-500" />
            <ServerCrash v-else-if="activeJob.status === 'interrupted' || activeJob.status === 'failed'" class="w-4 h-4 text-red-500" />
            <Upload v-else class="w-4 h-4 text-green-600" />
            <span class="text-sm font-medium text-gray-900 dark:text-gray-100">
              <template v-if="jobRunning">Generation running on the server</template>
              <template v-else-if="activeJob.status === 'interrupted'">Run interrupted by a server restart</template>
              <template v-else-if="activeJob.status === 'failed'">Run failed</template>
              <template v-else-if="activeJob.status === 'stopped'">Run stopped</template>
              <template v-else>Run complete</template>
            </span>
          </div>

          <div class="flex items-center gap-2">
            <span class="text-xs text-gray-600 dark:text-gray-400">
              {{ jobProcessed }} / {{ jobTotal }} processed<template v-if="jobFailed"> · {{ jobFailed }} failed</template>
            </span>
            <button
              v-if="jobRunning"
              @click="handleAbort"
              class="px-3 py-1 bg-red-500 text-white text-xs font-medium rounded-lg hover:bg-red-600 flex items-center gap-1.5"
            >
              <XCircle class="w-3 h-3" />
              Stop
            </button>
          </div>
        </div>

        <!-- Failure / interruption detail, shown rather than hidden. A run that
             stopped short must say so instead of looking finished. -->
        <p v-if="activeJob.error" class="text-xs text-red-700 dark:text-red-300">
          {{ activeJob.error }}
        </p>

        <!-- Staging is a deliberate act: results sit on the server until the
             operator chooses to move them into the review tables. -->
        <div class="flex items-center justify-between gap-3 flex-wrap">
          <p class="text-xs text-gray-600 dark:text-gray-400">
            <template v-if="jobRunning">
              You can close this page or log out — the run continues. Results are saved as each file finishes.
            </template>
            <template v-else>
              Results are kept on the server. Staging moves them into the review tables; nothing reaches
              Nextcloud until you push from Review Data.
            </template>
          </p>

          <button
            v-if="!jobRunning && jobSucceeded > 0"
            @click="stageCurrentSelection"
            :disabled="isStaging"
            class="px-3 py-1.5 bg-gradient-to-r from-amber-500 to-orange-500 text-white text-xs font-medium rounded-lg hover:from-amber-600 hover:to-orange-600 disabled:opacity-50 flex items-center gap-1.5"
          >
            <Loader2 v-if="isStaging" class="w-3 h-3 animate-spin" />
            <Upload v-else class="w-3 h-3" />
            Stage {{ jobSucceeded }} result{{ jobSucceeded === 1 ? '' : 's' }}
          </button>
        </div>

        <!-- Durability warning. Only shown when the job directory is NOT on the
             volume, i.e. when a restart really would lose the run. -->
        <p v-if="!jobDurable" class="text-xs text-amber-700 dark:text-amber-300 flex items-start gap-1.5">
          <XCircle class="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
          Job files are not on a persistent volume in this deployment, so a server restart will lose any
          run that has not finished. Mount a volume at /app/data/.
        </p>

        <p v-if="jobError" class="text-xs text-red-600 dark:text-red-400">{{ jobError }}</p>
      </div>
    </div>
      <!-- Section Header -->
      <div class="p-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
        <div class="flex items-center gap-2">
          <span class="text-red-500">⊙</span>
          <h3 class="font-medium text-gray-900 dark:text-gray-100">Files Without Tags ({{ selectedFilesList.length }})</h3>
        </div>
        <div class="flex items-center gap-2">
          <!-- Staged counters (only shown once something has been staged) -->
          <div v-if="hasStagedItems" class="flex items-center gap-1.5 mr-1">
            <span v-if="stagedTagsCount" class="px-2 py-0.5 bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300 text-xs rounded-full">
              {{ stagedTagsCount }} tags staged
            </span>
            <span v-if="stagedDescriptionsCount" class="px-2 py-0.5 bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300 text-xs rounded-full">
              {{ stagedDescriptionsCount }} desc staged
            </span>
            <span v-if="stagedCaptionsCount" class="px-2 py-0.5 bg-teal-100 dark:bg-teal-900/50 text-teal-700 dark:text-teal-300 text-xs rounded-full">
              {{ stagedCaptionsCount }} caption{{ stagedCaptionsCount === 1 ? '' : 's' }} staged
            </span>
          </div>
          <button
            v-if="hasSelectedFiles"
            @click="clearAllFiles"
            class="ml-2 px-2 py-0.5 bg-red-500/10 text-red-600 dark:text-red-400 text-xs font-medium rounded-full hover:bg-red-500/20 flex items-center gap-1"
            title="Clear all files from selection">
            <X class="w-3 h-3" />
            Clear All
          </button>
        </div>
      </div>
      <!-- Bulk Staging Row -->
      <div v-if="hasSelectedFiles" class="px-4 py-3 dark:border-gray-700 border-b border-gray-200 dark:border-gray-700">
        <div class="flex items-center justify-end gap-2">
          <button
            @click="stageAllTags"
            :disabled="!hasSelectedFiles || isStaging"
            class="px-3 py-1.5 bg-amber-500 text-white text-xs font-medium rounded-full hover:bg-amber-600 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1"
          >
            <Loader2 v-if="isStaging" class="w-3 h-3 animate-spin" />
            <Sparkles v-else class="w-3 h-3" />
            Stage All Tags
          </button>
          <button
            @click="stageAllDescriptions"
            :disabled="!hasSelectedFiles || isStaging"
            class="px-3 py-1.5 bg-amber-500 text-white text-xs font-medium rounded-full hover:bg-amber-600 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1"
          >
            <Loader2 v-if="isStaging" class="w-3 h-3 animate-spin" />
            <Sparkles v-else class="w-3 h-3" />
            Stage All Descriptions
          </button>
          <button
            @click="stageAllCaptions"
            :disabled="!hasSelectedFiles || isStaging"
            class="px-3 py-1.5 bg-amber-500 text-white text-xs font-medium rounded-full hover:bg-amber-600 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1"
          >
            <Loader2 v-if="isStaging" class="w-3 h-3 animate-spin" />
            <Sparkles v-else class="w-3 h-3" />
            Stage All Captions
          </button>
          <button
            @click="stageAll"
            :disabled="!hasSelectedFiles || isStaging"
            class="px-3 py-1.5 bg-gradient-to-r from-amber-500 to-orange-500 text-white text-xs font-medium rounded-full hover:from-amber-600 hover:to-orange-600 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1"
          >
            <Loader2 v-if="isStaging" class="w-3 h-3 animate-spin" />
            <Sparkles v-else class="w-3 h-3" />
            Stage All
          </button>
          <button
            v-if="hasStagedItems"
            @click="clearStaging"
            class="px-3 py-1.5 bg-gray-500 text-white text-xs font-medium rounded-full hover:bg-gray-600 flex items-center gap-1"
          >
            <X class="w-3 h-3" />
            Clear Staging
          </button>
        </div>
      </div>
      <!-- File List Items (Lazy Loaded) -->
      <div class="divide-y divide-gray-200 dark:divide-gray-700">
        <div
          v-for="file in visibleFiles"
          :key="file.file_id"
          class="p-4 space-y-3"
        >
          <!-- File Header Row (always visible) -->
          <div class="flex items-center gap-3">
            <!-- Expand/Collapse Chevron -->
            <button
              @click.stop="toggleFileExpansion(file.file_id)"
              class="flex-shrink-0 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
            >
              <ChevronUp v-if="isFileExpanded(file.file_id)" class="w-4 h-4" />
              <ChevronDown v-else class="w-4 h-4" />
            </button>

            <!-- Thumbnail Preview -->
            <div v-if="isImage(file.mime_type)" class="flex-shrink-0">
              <img
                :src="getPreviewUrl(file.file_id, file.mime_type)!"
                :alt="file.file_name"
                class="w-16 h-16 rounded object-cover border border-gray-200 dark:border-gray-700 cursor-pointer hover:opacity-80 transition-opacity"
                @click.stop="openFullPreview(file)"
                loading="lazy"
              />
            </div>
            
            <!-- File Info -->
            <div class="flex-1 min-w-0">
              <h4 class="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">{{ file.file_name }}</h4>
              <p class="text-xs text-gray-500 dark:text-gray-400 truncate">{{ file.file_path }}</p>
            </div>
            
            <!-- Remove File Button -->
            <button
              @click.stop="removeFileFromSelection(file.file_id)"
              class="flex-shrink-0 p-1.5 text-gray-400 hover:text-red-500 dark:hover:text-red-400 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-full transition-colors"
              title="Remove file from selection"
            >
              <X class="w-4 h-4" />
            </button>
            
            <!-- Action Buttons Area: Two-row layout (hidden during any generation for this file) -->
            <div v-if="!isFileGenerating(file.file_id) && !isAnyPillGenerating(file.file_id)" class="ml-4 flex flex-col items-end gap-1.5">
              
              <!-- Row 1: Staging Pills Only (shown when any content has been generated) -->
              <div v-if="fileHasTags(file.file_id) || fileHasDesc(file.file_id) || fileHasCaption(file.file_id)" class="flex items-center gap-2 flex-wrap justify-end">
                <!-- Staged Tags Indicator -->
                <div v-if="isTagStaged(file.file_id)" class="px-2 py-1 bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300 text-xs rounded-full flex items-center gap-1">
                  <span>✓ Staged</span>
                  <button @click.stop="unstageTags(file.file_id)" class="ml-0.5 hover:text-amber-900 dark:hover:text-amber-100">
                    <X class="w-3 h-3" />
                  </button>
                </div>
                
                <!-- Stage Tags Pill (shown when tags exist but not staged) -->
                <button
                  v-if="!isTagStaged(file.file_id) && fileHasTags(file.file_id)"
                  @click="stageTags(file.file_id)"
                  class="px-3 py-1.5 bg-amber-500 text-white text-xs font-medium rounded-full hover:bg-amber-600 flex items-center gap-1"
                >
                  <Sparkles class="w-3 h-3" />
                  Stage Tags
                </button>
                
                <!-- Staged Description Indicator -->
                <div v-if="isDescriptionStaged(file.file_id)" class="px-2 py-1 bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300 text-xs rounded-full flex items-center gap-1">
                  <span>✓ Staged</span>
                  <button @click.stop="unstageDescription(file.file_id)" class="ml-0.5 hover:text-amber-900 dark:hover:text-amber-100">
                    <X class="w-3 h-3" />
                  </button>
                </div>
                
                <!-- Stage Description Pill (shown when description exists but not staged) -->
                <button
                  v-if="!isDescriptionStaged(file.file_id) && fileHasDesc(file.file_id)"
                  @click="stageDescription(file.file_id)"
                  class="px-3 py-1.5 bg-amber-500 text-white text-xs font-medium rounded-full hover:bg-amber-600 flex items-center gap-1"
                >
                  <Sparkles class="w-3 h-3" />
                  Stage Description
                </button>

                <!-- Staged Caption Indicator -->
                <div v-if="isCaptionStaged(file.file_id)" class="px-2 py-1 bg-teal-100 dark:bg-teal-900/50 text-teal-700 dark:text-teal-300 text-xs rounded-full flex items-center gap-1">
                  <span>✓ Caption Staged</span>
                  <button @click.stop="unstageCaption(file.file_id)" class="ml-0.5 hover:text-teal-900 dark:hover:text-teal-100">
                    <X class="w-3 h-3" />
                  </button>
                </div>

                <!-- Stage Caption Pill (shown when caption exists but not staged) -->
                <button
                  v-if="!isCaptionStaged(file.file_id) && fileHasCaption(file.file_id)"
                  @click="stageCaption(file.file_id)"
                  class="px-3 py-1.5 bg-amber-500 text-white text-xs font-medium rounded-full hover:bg-amber-600 flex items-center gap-1"
                >
                  <Sparkles class="w-3 h-3" />
                  Stage Caption
                </button>
              </div>
              
              <!-- Row 2: Main Action Button (collapsed) or Split Generate Pills (expanded) -->
              <!-- State 1: Nothing generated yet - Purple "Generate Classifications" -->
              <template v-if="!fileHasTags(file.file_id) && !fileHasDesc(file.file_id) && !fileHasCaption(file.file_id)">
                <!-- Collapsed state: Single purple button -->
                <button
                  v-if="!splitButtons[file.file_id]"
                  @click="splitButtons[file.file_id] = true"
                  :disabled="!hasSelectedFiles"
                  class="px-4 py-1.5 bg-gradient-to-r from-purple-500 to-blue-500 text-white text-xs font-medium rounded-full hover:from-purple-600 hover:to-blue-600 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5 shadow-md"
                >
                  <Sparkles class="w-3 h-3" />
                  Generate Classifications
                </button>
                
                <!-- Expanded state: Split pills in Row 2, Re-Generate pill stays in Row 2 -->
                <template v-else>
                  <div class="flex items-center gap-2 flex-wrap justify-end">
                    <!-- Generate Tags pill with animation when generating -->
                    <button
                      v-if="isPillGenerating(file.file_id, 'tags')"
                      disabled
                      class="px-3 py-1.5 bg-purple-500 text-white text-xs font-medium rounded-full flex items-center gap-1.5 animate-shimmer"
                    >
                      <Loader2 class="w-3 h-3 animate-spin" />
                      Generating...
                    </button>
                    <button
                      v-else
                      @click="generateTagsForFile(file.file_id)"
                      :disabled="!hasSelectedFiles"
                      class="px-3 py-1.5 bg-purple-500 text-white text-xs font-medium rounded-full hover:bg-purple-600 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
                    >
                      <Sparkles class="w-3 h-3" />
                      Generate Tags
                    </button>
                    <!-- Generate Description pill with animation when generating -->
                    <button
                      v-if="isPillGenerating(file.file_id, 'description')"
                      disabled
                      class="px-3 py-1.5 bg-blue-500 text-white text-xs font-medium rounded-full flex items-center gap-1.5 animate-shimmer"
                    >
                      <Loader2 class="w-3 h-3 animate-spin" />
                      Generating...
                    </button>
                    <button
                      v-else
                      @click="generateDescriptionForFile(file.file_id)"
                      :disabled="!hasSelectedFiles"
                      class="px-3 py-1.5 bg-blue-500 text-white text-xs font-medium rounded-full hover:bg-blue-600 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
                    >
                      <Sparkles class="w-3 h-3" />
                      Generate Description
                    </button>
                    <!-- Generate Caption pill with animation when generating -->
                    <button
                      v-if="isPillGenerating(file.file_id, 'caption')"
                      disabled
                      class="px-3 py-1.5 bg-teal-500 text-white text-xs font-medium rounded-full flex items-center gap-1.5 animate-shimmer"
                    >
                      <Loader2 class="w-3 h-3 animate-spin" />
                      Generating...
                    </button>
                    <button
                      v-else
                      @click="generateCaptionForFile(file.file_id)"
                      :disabled="!hasSelectedFiles"
                      class="px-3 py-1.5 bg-teal-500 text-white text-xs font-medium rounded-full hover:bg-teal-600 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
                    >
                      <Sparkles class="w-3 h-3" />
                      Generate Caption
                    </button>
                  </div>
                </template>
              </template>
              
              <!-- State 2: PARTIALLY generated (not all three) - Yellow "Re-Generate Classification".
                   Covers any combination that includes only some of tags / descriptions / captions,
                   e.g. caption-only or tags+caption. -->
              <template v-else-if="!hasGeneratedAll(file.file_id)">
                <!-- Collapsed state: Single yellow button -->
                <button
                  v-if="!splitButtons[file.file_id]"
                  @click="splitButtons[file.file_id] = true"
                  :disabled="!hasSelectedFiles"
                  class="px-4 py-1.5 bg-amber-500 text-white text-xs font-medium rounded-full hover:bg-amber-600 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5 shadow-md"
                >
                  <Sparkles class="w-3 h-3" />
                  Re-Generate Classification
                </button>
                
                <!-- Expanded state: Split pills in Row 2 -->
                <template v-else>
                  <div class="flex items-center gap-2 flex-wrap justify-end">
                    <!-- Generate Tags pill with animation when generating -->
                    <button
                      v-if="isPillGenerating(file.file_id, 'tags')"
                      disabled
                      class="px-3 py-1.5 bg-purple-500 text-white text-xs font-medium rounded-full flex items-center gap-1.5 animate-shimmer"
                    >
                      <Loader2 class="w-3 h-3 animate-spin" />
                      Generating...
                    </button>
                    <button
                      v-else
                      @click="generateTagsForFile(file.file_id)"
                      :disabled="!hasSelectedFiles"
                      class="px-3 py-1.5 bg-purple-500 text-white text-xs font-medium rounded-full hover:bg-purple-600 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
                    >
                      <Sparkles class="w-3 h-3" />
                      Generate Tags
                    </button>
                    <!-- Generate Description pill with animation when generating -->
                    <button
                      v-if="isPillGenerating(file.file_id, 'description')"
                      disabled
                      class="px-3 py-1.5 bg-blue-500 text-white text-xs font-medium rounded-full flex items-center gap-1.5 animate-shimmer"
                    >
                      <Loader2 class="w-3 h-3 animate-spin" />
                      Generating...
                    </button>
                    <button
                      v-else
                      @click="generateDescriptionForFile(file.file_id)"
                      :disabled="!hasSelectedFiles"
                      class="px-3 py-1.5 bg-blue-500 text-white text-xs font-medium rounded-full hover:bg-blue-600 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
                    >
                      <Sparkles class="w-3 h-3" />
                      Generate Description
                    </button>
                    <!-- Generate Caption pill with animation when generating -->
                    <button
                      v-if="isPillGenerating(file.file_id, 'caption')"
                      disabled
                      class="px-3 py-1.5 bg-teal-500 text-white text-xs font-medium rounded-full flex items-center gap-1.5 animate-shimmer"
                    >
                      <Loader2 class="w-3 h-3 animate-spin" />
                      Generating...
                    </button>
                    <button
                      v-else
                      @click="generateCaptionForFile(file.file_id)"
                      :disabled="!hasSelectedFiles"
                      class="px-3 py-1.5 bg-teal-500 text-white text-xs font-medium rounded-full hover:bg-teal-600 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
                    >
                      <Sparkles class="w-3 h-3" />
                      Generate Caption
                    </button>
                  </div>
                </template>
              </template>

              <!-- State 3: ALL THREE generated (tags + description + caption) - Green "Re-Generate Classification" -->
              <template v-else>
                <!-- Collapsed state: Single green button -->
                <button
                  v-if="!splitButtons[file.file_id]"
                  @click="splitButtons[file.file_id] = true"
                  :disabled="!hasSelectedFiles"
                  class="px-4 py-1.5 bg-green-500 text-white text-xs font-medium rounded-full hover:bg-green-600 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5 shadow-md"
                >
                  <Sparkles class="w-3 h-3" />
                  Re-Generate Classification
                </button>
                
                <!-- Expanded state: Split pills in Row 2 -->
                <template v-else>
                  <div class="flex items-center gap-2 flex-wrap justify-end">
                    <!-- Generate Tags pill with animation when generating -->
                    <button
                      v-if="isPillGenerating(file.file_id, 'tags')"
                      disabled
                      class="px-3 py-1.5 bg-purple-500 text-white text-xs font-medium rounded-full flex items-center gap-1.5 animate-shimmer"
                    >
                      <Loader2 class="w-3 h-3 animate-spin" />
                      Generating...
                    </button>
                    <button
                      v-else
                      @click="generateTagsForFile(file.file_id)"
                      :disabled="!hasSelectedFiles"
                      class="px-3 py-1.5 bg-purple-500 text-white text-xs font-medium rounded-full hover:bg-purple-600 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
                    >
                      <Sparkles class="w-3 h-3" />
                      Generate Tags
                    </button>
                    <!-- Generate Description pill with animation when generating -->
                    <button
                      v-if="isPillGenerating(file.file_id, 'description')"
                      disabled
                      class="px-3 py-1.5 bg-blue-500 text-white text-xs font-medium rounded-full flex items-center gap-1.5 animate-shimmer"
                    >
                      <Loader2 class="w-3 h-3 animate-spin" />
                      Generating...
                    </button>
                    <button
                      v-else
                      @click="generateDescriptionForFile(file.file_id)"
                      :disabled="!hasSelectedFiles"
                      class="px-3 py-1.5 bg-blue-500 text-white text-xs font-medium rounded-full hover:bg-blue-600 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
                    >
                      <Sparkles class="w-3 h-3" />
                      Generate Description
                    </button>
                    <!-- Generate Caption pill with animation when generating -->
                    <button
                      v-if="isPillGenerating(file.file_id, 'caption')"
                      disabled
                      class="px-3 py-1.5 bg-teal-500 text-white text-xs font-medium rounded-full flex items-center gap-1.5 animate-shimmer"
                    >
                      <Loader2 class="w-3 h-3 animate-spin" />
                      Generating...
                    </button>
                    <button
                      v-else
                      @click="generateCaptionForFile(file.file_id)"
                      :disabled="!hasSelectedFiles"
                      class="px-3 py-1.5 bg-teal-500 text-white text-xs font-medium rounded-full hover:bg-teal-600 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
                    >
                      <Sparkles class="w-3 h-3" />
                      Generate Caption
                    </button>
                  </div>
                </template>
              </template>
            </div>
            
            <!-- Per-file Generating spinner (shown when any generation is in progress for this file) -->
            <button
              v-if="isFileGenerating(file.file_id) || isAnyPillGenerating(file.file_id)"
              disabled
              class="ml-4 px-3 py-1.5 bg-gray-100 dark:bg-gray-700 text-gray-500 text-xs font-medium rounded-full flex items-center gap-1"
            >
              <Loader2 class="w-3 h-3 animate-spin" />
              Generating...
            </button>
              
          </div>
          
          <!-- Collapsible Review Data Section (only visible when expanded) -->
          <div v-if="isFileExpanded(file.file_id)" class="mt-3 pt-3 border-t border-gray-200 dark:border-gray-700 space-y-3">
            <!-- AI Generated Tags -->
            <div>
              <label class="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1.5">AI Generated Tags:</label>
              <div class="flex flex-wrap gap-1">
                <span
                  v-for="tag in tagsForFile(file.file_id)"
                  :key="tag.id"
                  :class="file.existing_tags && isDuplicateTag(tag.name, file.existing_tags)
                    ? 'px-2 py-1 bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300 text-xs rounded-full border border-amber-300 dark:border-amber-700'
                    : 'px-2 py-1 bg-purple-100 dark:bg-purple-900/50 text-purple-700 dark:text-purple-300 text-xs rounded-full'"
                  :title="file.existing_tags && isDuplicateTag(tag.name, file.existing_tags) ? 'Duplicate of existing tag' : ''"
                >
                  {{ tag.name }}
                </span>
                <span v-if="tagsForFile(file.file_id).length === 0" class="text-xs text-gray-500 italic">
                  No tags generated yet
                </span>
              </div>
            </div>
            
            <!-- Generated Description -->
            <div>
              <label class="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1.5">Description:</label>
              <div v-if="descriptionForFile(file.file_id)" class="p-2 bg-gray-50 dark:bg-gray-700/50 rounded text-xs text-gray-700 dark:text-gray-300 leading-relaxed">
                {{ descriptionForFile(file.file_id) }}
              </div>
              <p v-else class="text-xs text-gray-500 italic">No description generated yet</p>
            </div>

            <!-- Generated Caption (internal default title) -->
            <div>
              <label class="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1.5">Caption:</label>
              <div v-if="captionForFile(file.file_id)" class="p-2 bg-teal-50 dark:bg-teal-900/20 rounded text-xs text-gray-800 dark:text-gray-200 font-medium">
                {{ captionForFile(file.file_id) }}
                <span class="ml-1.5 px-1.5 py-0.5 bg-teal-100 dark:bg-teal-900/50 text-teal-700 dark:text-teal-300 rounded text-[10px] font-normal">AI</span>
              </div>
              <p v-else class="text-xs text-gray-500 italic">No caption generated yet</p>
            </div>
            
            <!-- Original Tags (if any) -->
            <div v-if="file.existing_tags && file.existing_tags.length > 0">
              <label class="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1.5">Original Tags:</label>
              <div class="flex flex-wrap gap-1">
                <span
                  v-for="tag in file.existing_tags"
                  :key="tag.id"
                  class="px-2 py-1 bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 text-xs rounded"
                >
                  {{ tag.name }}
                </span>
              </div>
            </div>
          </div>
        </div>
        
        <!-- Loading Sentinel: Intersection Observer target for lazy loading -->
        <div
          v-if="hasMoreFiles"
          ref="sentinelRef"
          class="p-4 text-center"
        >
          <div class="text-xs text-gray-400 dark:text-gray-500">
            Loading more files...
          </div>
        </div>
      </div>
      
      <!-- Loading Status Footer -->
      <div v-if="selectedFilesList.length > 20" class="px-4 py-3 border-t border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/50">
        <div class="text-xs text-gray-500 dark:text-gray-400 text-center">
          Showing {{ visibleFiles.length }} of {{ selectedFilesList.length }} files
          <span v-if="hasMoreFiles" class="ml-2">(scroll to load more)</span>
        </div>
      </div>
    </div>

    <!-- Empty State -->
    <div v-else class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-12 text-center">
      <Sparkles class="w-12 h-12 text-gray-400 mx-auto mb-4" />
      <h3 class="text-lg font-medium text-gray-900 dark:text-gray-100 mb-2">No Files Selected</h3>
      <p class="text-gray-500 dark:text-gray-400 mb-4">Please select files in the Scan Files step first.</p>
      <NuxtLink to="/tags-and-tagging/scan-files" class="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700">
        <ArrowLeft class="w-4 h-4" />
        Go to Scan Files
      </NuxtLink>
    </div>

    <!-- Navigation -->
    <div class="flex justify-between">
      <NuxtLink to="/tags-and-tagging/scan-files" class="px-4 py-2 bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300 rounded-lg hover:bg-gray-300 dark:hover:bg-gray-600 flex items-center gap-2">
        <ArrowLeft class="w-4 h-4" />
        Back to Scan Files
      </NuxtLink>
      <!-- "Apply Tags" undersold this step: it advances to the review of ALL staged
           output (tags, descriptions and captions), not a tags-only action.
           The disabled state keys off all three maps, not tags alone. -->
      <NuxtLink
        to="/tags-and-tagging/review-data"
        :title="hasNothingGenerated ? 'Generate tags, descriptions or captions first' : 'Review the staged tags, descriptions and captions'"
        :class="['px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 flex items-center gap-2 transition-colors', hasNothingGenerated ? 'opacity-50 cursor-not-allowed' : '']"
      >
        Review Staged Files
        <ArrowRight class="w-4 h-4" />
      </NuxtLink>
    </div>
  </div>

  <!-- Image Preview Modal -->
  <ImagePreviewModal :state="previewState" :close="closePreview" :navigate="navigatePreview" />
</template>

<style scoped>
@keyframes shimmerFlow {
  0% {
    background-position: -200% 0;
  }
  100% {
    background-position: 200% 0;
  }
}

.animate-shimmer {
  background: linear-gradient(90deg, var(--tw-gradient-stops));
  background-image: linear-gradient(90deg, rgba(255,255,255,0.1) 0%, rgba(255,255,255,0.4) 50%, rgba(255,255,255,0.1) 100%);
  background-size: 200% 100%;
  animation: shimmerFlow 1.5s linear infinite;
}

/* Progress bar shimmer overlay - flows left to right with visible white pulse */
.shimmer-overlay {
  background-image: linear-gradient(
    90deg,
    rgba(255, 255, 255, 0) 0%,
    rgba(255, 255, 255, 0.15) 20%,
    rgba(255, 255, 255, 0.5) 50%,
    rgba(255, 255, 255, 0.15) 80%,
    rgba(255, 255, 255, 0) 100%
  );
  background-size: 200% 100%;
  animation: shimmerFlow 1.5s ease-in-out infinite;
  z-index: 1;
  pointer-events: none;
}

/* Generate button fade transition - fades out when hovering over parent */
.generate-main-btn {
  transition: opacity 0.2s ease-in-out, transform 0.2s ease-in-out;
}

.group:hover .generate-main-btn {
  opacity: 0;
  transform: translateY(-4px);
}

/* Hover menu fade transition */
.hover-menu {
  transition: opacity 0.2s ease-in-out, transform 0.2s ease-in-out;
}
</style>
