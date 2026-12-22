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
 * LAYOUT — near-fullscreen, artwork first
 * The dialog fills the viewport and splits into two columns: the picture on the left
 * takes every pixel it can get, the metadata sits in a fixed-width rail on the right
 * with its own scroll. This is a shop back-office and the pictures ARE the product,
 * so a small centred card that wastes most of the screen is the wrong trade. The rail
 * scrolls independently, so a long description never shrinks the artwork.
 *
 * The picture pane can be collapsed with one click for operators who want the metadata
 * unobstructed, and restored without reopening the file.
 *
 * ZOOM & PAN (the artwork pane)
 * Wheel zooms around the cursor, drag pans, double-click toggles fit/zoomed. Implemented
 * with a CSS transform on the <img> rather than native scroll, because `object-contain`
 * plus a transform keeps the image centred and crisp at every scale instead of letting
 * the browser rasterise a downscaled copy.
 *
 * Two details that are easy to get wrong and are handled here:
 *   1. The wheel listener is registered NON-passive via addEventListener. Vue's
 *      `@wheel` is passive by default in Chrome, so preventDefault() would be ignored
 *      and the page behind the dialog would scroll while you zoomed.
 *   2. Zoom is clamped to the natural pixel size of the preview. Scaling past 100%
 *      only interpolates pixels — for genuine detail you want the full-screen viewer,
 *      which is what the ExternalLink button opens.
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
import { onUnmounted, ref, watch, computed, nextTick } from 'vue'
import {
  X, Loader2, Tag, FileText, Quote, Store,
  Maximize2, Minimize2, ExternalLink,
  ZoomIn, ZoomOut, RotateCcw,
} from 'lucide-vue-next'

/** Zoom bounds, as multiples of the fit-to-pane size. */
const ZOOM_MIN = 1
const ZOOM_MAX = 8
/** Wheel delta → scale factor. 1.0015 per px of deltaY feels 1:1 without being twitchy. */
const ZOOM_WHEEL_SPEED = 0.0015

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

const props = withDefaults(defineProps<{
  /** Numeric Nextcloud file id. */
  fileId: number | string
  /** Filename from the calling page; used as the heading until the fetch lands. */
  fileName?: string
  /** Preview URL for the enlarged picture. */
  previewUrl?: string
  /**
   * Set while a HIGHER layer (the full-screen ImagePreviewModal, z-[100]) is open on
   * top of this dialog. Both listen for Escape on the window, so without this a single
   * keypress would close the viewer AND the details modal underneath it, dumping the
   * user back on the grid.
   */
  escapeDisabled?: boolean
}>(), {
  escapeDisabled: false,
})

/**
 * Collapse / restore the artwork pane. Defaults to visible: the artwork is the reason
 * this modal exists.
 */
const showImage = ref(true)

// ---------- Zoom & pan state ----------
// `scale` is a multiple of the fit-to-pane size; `offsetX/Y` is the pan in px.
const scale = ref(1)
const offsetX = ref(0)
const offsetY = ref(0)
const isPanning = ref(false)

const viewportRef = ref<HTMLElement | null>(null)
const imgRef = ref<HTMLImageElement | null>(null)

/** The element the wheel listener is currently bound to, so it can be unbound cleanly. */
let wheelEl: HTMLElement | null = null

// Where the drag started, and the offset at that moment. Kept outside the reactive
// state: it is scratch data, and re-rendering on every mousemove would be wasteful.
let dragStartX = 0
let dragStartY = 0
let dragOriginX = 0
let dragOriginY = 0

const canZoomIn = computed(() => scale.value < ZOOM_MAX)
const canZoomOut = computed(() => scale.value > ZOOM_MIN)
const isZoomed = computed(() => scale.value > ZOOM_MIN + 0.01)
const zoomPercent = computed(() => Math.round(scale.value * 100))

/**
 * Clamp a requested scale into range. The upper bound is deliberately modest: past
 * the preview's own pixel size a CSS transform only interpolates, so real detail
 * comes from the full-screen viewer rather than from pushing ZOOM_MAX higher.
 */
function clampScale(next: number) {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, next))
}

/**
 * Keep the image from being dragged entirely out of view. The bound is half the
 * SCALED overflow on each axis: at scale 1 there is no overflow, so the offset is
 * pinned to 0 and the artwork stays centred.
 */
function clampOffsets() {
  const el = viewportRef.value
  const img = imgRef.value
  if (!el || !img) return

  const maxX = Math.max(0, (img.clientWidth * scale.value - el.clientWidth) / 2)
  const maxY = Math.max(0, (img.clientHeight * scale.value - el.clientHeight) / 2)

  offsetX.value = Math.min(maxX, Math.max(-maxX, offsetX.value))
  offsetY.value = Math.min(maxY, Math.max(-maxY, offsetY.value))
}

/**
 * Zoom towards a point inside the viewport rather than towards its centre, which is
 * what makes wheel-zoom feel anchored to the cursor.
 *
 * @param clientX Pointer X in viewport coordinates
 * @param clientY Pointer Y in viewport coordinates
 * @param nextScale Requested scale (already clamped by the caller for buttons)
 */
function zoomTo(clientX: number, clientY: number, nextScale: number) {
  const el = viewportRef.value
  if (!el) return

  const target = clampScale(nextScale)
  const rect = el.getBoundingClientRect()

  // Pointer position relative to the viewport CENTRE — the transform origin.
  const px = clientX - (rect.left + rect.width / 2)
  const py = clientY - (rect.top + rect.height / 2)

  // Holding the cursor over one spot while scaling means the content under it must
  // not slide: offset scales with the zoom, adjusted by where the cursor sits.
  const ratio = target / scale.value
  offsetX.value = px - (px - offsetX.value) * ratio
  offsetY.value = py - (py - offsetY.value) * ratio
  scale.value = target

  clampOffsets()
}

/** Zoom about the centre of the pane — used by the +/− buttons and the keyboard. */
function zoomByCenter(factor: number) {
  const el = viewportRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  zoomTo(rect.left + rect.width / 2, rect.top + rect.height / 2, scale.value * factor)
}

function onWheel(event: WheelEvent) {
  // Registered non-passive (see below) precisely so this is allowed to work.
  event.preventDefault()
  const factor = Math.exp(-event.deltaY * ZOOM_WHEEL_SPEED)
  zoomTo(event.clientX, event.clientY, scale.value * factor)
}

/** Double-click toggles between fit and a comfortable 2.5× inspection zoom. */
function onDoubleClick(event: MouseEvent) {
  if (isZoomed.value) {
    resetZoom()
  } else {
    zoomTo(event.clientX, event.clientY, 2.5)
  }
}

function onPointerDown(event: PointerEvent) {
  // Only the primary button pans, and only once there is something to pan: at fit
  // the image fills the pane, so a drag would have nowhere to go.
  if (event.button !== 0 || !isZoomed.value) return
  isPanning.value = true
  dragStartX = event.clientX
  dragStartY = event.clientY
  dragOriginX = offsetX.value
  dragOriginY = offsetY.value
  // Capture on the element itself so the drag survives the cursor leaving the pane.
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
}

function onPointerMove(event: PointerEvent) {
  if (!isPanning.value) return
  offsetX.value = dragOriginX + (event.clientX - dragStartX)
  offsetY.value = dragOriginY + (event.clientY - dragStartY)
  clampOffsets()
}

function onPointerUp(event: PointerEvent) {
  if (!isPanning.value) return
  isPanning.value = false
  const el = event.currentTarget as HTMLElement
  if (el.hasPointerCapture(event.pointerId)) el.releasePointerCapture(event.pointerId)
}

function resetZoom() {
  scale.value = 1
  offsetX.value = 0
  offsetY.value = 0
}

// Switching files must not inherit the previous file's zoom, and collapsing/restoring
// the pane changes its size, so the offsets need re-clamping against the new box.
watch(() => props.fileId, resetZoom)
watch(showImage, () => nextTick(clampOffsets))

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
    // Guard against a stale response: if the operator moved to another file while this
    // request was in flight, the older payload must not overwrite the newer one.
    const requestedFileId = props.fileId
    const result = await $fetch<FileMetadata>(`/api/files/${requestedFileId}/metadata`)
    if (requestedFileId !== props.fileId) return
    metadata.value = result
  } catch (error: any) {
    loadError.value = error?.statusMessage || error?.message || 'Failed to load file details'
  } finally {
    loading.value = false
  }
}

// Escape closes, matching the other modals in this app. The listener lives on the
// window because the dialog is teleported to <body> and never holds focus.
// `+`/`-`/`0` drive the zoom so it is reachable without the mouse.
function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    if (props.escapeDisabled) return   // a higher layer owns the keypress right now
    emit('close')
    return
  }
  if (!showImage.value) return
  if (event.key === '+' || event.key === '=') zoomByCenter(1.25)
  if (event.key === '-' || event.key === '_') zoomByCenter(0.8)
  if (event.key === '0') resetZoom()
}

watch(() => props.fileId, loadMetadata, { immediate: true })

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeydown)
  detachWheelListener()
})

/**
 * The wheel listener is attached manually and NON-passively.
 *
 * Vue's `@wheel` compiles to a passive listener in Chrome, where `preventDefault()`
 * is a no-op — zooming would scroll the page behind the dialog instead. Attaching by
 * hand with `{ passive: false }` is the only reliable way to own the gesture.
 */
function attachWheelListener() {
  const el = viewportRef.value
  if (!el || wheelEl === el) return
  detachWheelListener()
  wheelEl = el
  el.addEventListener('wheel', onWheel, { passive: false })
}

function detachWheelListener() {
  if (!wheelEl) return
  wheelEl.removeEventListener('wheel', onWheel)
  wheelEl = null
}

// The pane is created/destroyed by v-if (collapse toggle), so bind/unbind with it.
watch(
  () => (showImage.value ? viewportRef.value : null),
  (el) => { if (el) attachWheelListener(); else detachWheelListener() }
)

// Re-clamp after the image itself loads: the bounds depend on its real pixel size.
watch(imgRef, (el) => { if (el) nextTick(clampOffsets) })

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
      class="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-3 bg-black/70"
      @click.self="emit('close')"
    >
      <!--
        Near-fullscreen shell. `min-h-0` on the flex children is what lets the two
        columns scroll internally instead of the whole dialog overflowing.
      -->
      <div
        class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 w-full h-[calc(100vh-1.5rem)] sm:h-[calc(100vh-2rem)] flex flex-col shadow-2xl overflow-hidden"
      >
        <!-- Header -->
        <div class="flex items-start justify-between gap-3 px-5 py-3 border-b border-gray-200 dark:border-gray-700 flex-shrink-0">
          <div class="min-w-0">
            <h3 class="text-base font-semibold text-gray-900 dark:text-gray-100 truncate">
              {{ metadata?.fileName || fileName || 'File details' }}
            </h3>
            <p class="mt-0.5 text-[11px] text-gray-500 dark:text-gray-400">
              Read-only — manage tags, captions and descriptions in
              <NuxtLink
                to="/tags-and-tagging/sync"
                class="underline hover:text-gray-700 dark:hover:text-gray-300"
              >Tags & Descriptions Manager</NuxtLink>
            </p>
          </div>
          <div class="flex items-center gap-1 flex-shrink-0">
            <!-- Collapse / restore the artwork pane. Only offered when there IS one. -->
            <button
              v-if="previewUrl"
              @click="showImage = !showImage"
              class="p-1.5 rounded-md text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
              :title="showImage ? 'Hide picture' : 'Show picture'"
            >
              <Minimize2 v-if="showImage" class="w-4 h-4" />
              <Maximize2 v-else class="w-4 h-4" />
            </button>
            <button
              v-if="previewUrl"
              @click="emit('enlarge')"
              class="p-1.5 rounded-md text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
              title="Open full-screen viewer"
            >
              <ExternalLink class="w-4 h-4" />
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

        <!-- Two columns: artwork (grows) | metadata rail (fixed width, own scroll).
             On narrow screens they stack, image first. -->
        <div class="flex-1 min-h-0 flex flex-col lg:flex-row">
          <!-- ---------- LEFT: the artwork, taking every pixel it can get ----------
               Wheel = zoom (bound non-passively in script), drag = pan,
               double-click = toggle fit / 2.5×. -->
          <div
            v-if="previewUrl && showImage"
            ref="viewportRef"
            class="relative flex-1 min-h-0 min-w-0 bg-gray-900 dark:bg-black overflow-hidden flex items-center justify-center p-2 select-none"
            :class="isPanning ? 'cursor-grabbing' : (isZoomed ? 'cursor-grab' : 'cursor-zoom-in')"
            @pointerdown="onPointerDown"
            @pointermove="onPointerMove"
            @pointerup="onPointerUp"
            @pointercancel="onPointerUp"
            @dblclick="onDoubleClick"
          >
            <img
              ref="imgRef"
              :src="previewUrl"
              :alt="metadata?.fileName || fileName || ''"
              class="max-w-full max-h-full object-contain origin-center will-change-transform"
              :style="{
                transform: `translate(${offsetX}px, ${offsetY}px) scale(${scale})`,
                transition: isPanning ? 'none' : 'transform 120ms ease-out',
              }"
              draggable="false"
              @error="onImageError"
              @load="clampOffsets"
            />

            <!-- Zoom controls — floating so they cost the artwork no layout space -->
            <div
              class="absolute bottom-3 right-3 z-10 flex items-center gap-0.5 p-1 rounded-lg bg-black/60 backdrop-blur-sm"
              @pointerdown.stop
            >
              <button
                @click="zoomByCenter(0.8)"
                :disabled="!canZoomOut"
                class="p-1.5 rounded text-white/80 hover:text-white hover:bg-white/10 disabled:opacity-30 disabled:hover:bg-transparent transition-colors"
                title="Zoom out (−)"
              >
                <ZoomOut class="w-4 h-4" />
              </button>
              <button
                @click="resetZoom"
                class="px-2 py-1 rounded text-xs font-medium tabular-nums text-white/80 hover:text-white hover:bg-white/10 transition-colors"
                :title="isZoomed ? 'Reset to fit (0)' : 'Fit to pane'"
              >
                {{ zoomPercent }}%
              </button>
              <button
                @click="zoomByCenter(1.25)"
                :disabled="!canZoomIn"
                class="p-1.5 rounded text-white/80 hover:text-white hover:bg-white/10 disabled:opacity-30 disabled:hover:bg-transparent transition-colors"
                title="Zoom in (+)"
              >
                <ZoomIn class="w-4 h-4" />
              </button>
              <button
                v-if="isZoomed"
                @click="resetZoom"
                class="p-1.5 rounded text-white/80 hover:text-white hover:bg-white/10 transition-colors"
                title="Reset zoom and centre"
              >
                <RotateCcw class="w-4 h-4" />
              </button>
            </div>

            <!-- Hint, shown only while the artwork is at fit — it disappears once the
                 operator has discovered the gesture on their own. -->
            <p
              v-if="!isZoomed"
              class="absolute bottom-3 left-3 z-10 px-2 py-1 rounded text-[11px] text-white/60 bg-black/50 pointer-events-none"
            >
              Scroll to zoom · double-click to zoom in
            </p>
          </div>

          <!-- ---------- RIGHT: metadata rail ---------- -->
          <!-- Scrolls as a whole; the description block below ALSO caps its own height,
               so a very long description scrolls within its section rather than pushing
               the rest of the rail out of reach. -->
          <div
            class="w-full lg:w-[24rem] xl:w-[28rem] flex-shrink-0 min-h-0 lg:border-l border-gray-200 dark:border-gray-700 overflow-y-auto px-5 py-4"
            :class="previewUrl && showImage ? '' : 'lg:w-full'"
          >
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
                   pushing the rest of the rail out of reach. -->
              <div v-else class="max-h-64 overflow-y-auto space-y-2 pr-1">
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
          </div><!-- /metadata rail -->
        </div><!-- /two columns -->
      </div>
    </div>
  </Teleport>
</template>