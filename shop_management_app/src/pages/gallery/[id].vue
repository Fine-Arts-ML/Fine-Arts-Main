<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuth } from '~/composables/useAuth'
import { useGalleryLayout } from '~/composables/useGalleryLayout'
import {
  ChevronLeft,
  ChevronRight,
  X,
  Image as ImageIcon,
  Loader2,
  ArrowLeft,
  LayoutGrid,
  MessageSquare,
} from 'lucide-vue-next'
import LikeButton from '~/components/gallery/LikeButton.vue'
import ClaimButton from '~/components/gallery/ClaimButton.vue'
import AnnotationPanel from '~/components/gallery/AnnotationPanel.vue'

// Auth
const { isGuest } = useAuth()

// Column layout control (1-6 columns)
const { columns: columnCount, setColumns: setColumnCount } = useGalleryLayout(3)

// Route param
const route = useRoute()
const galleryId = computed(() => parseInt(route.params.id as string, 10))

// Gallery data
const gallery = ref<any>(null)
const images = ref<any[]>([])
const currentImageIndex = ref(0)
const loading = ref(false)
const error = ref<string | null>(null)

// Modal state
const showModal = ref(false)
const showLargePreview = ref(false)

// Hover tracking (per-image fileId) for overlay bubble visibility
const isHovering = ref<number | null>(null)

// Annotation panel state
const showAnnotationPanel = ref(false)
const annotationTargetImage = ref<{ fileId: number; fileName: string } | null>(null)

// Like/Claim states per image
type ClaimStatus = 'pending' | 'claimed' | 'declined'
const imageLikes = ref<Record<number, number>>({})
const imageClaims = ref<Record<number, { status: ClaimStatus; id: number } | null>>({})

// Open annotation panel for an image
function openAnnotationPanel(image: any) {
  annotationTargetImage.value = {
    fileId: image.fileId,
    fileName: image.fileName || 'Image',
  }
  showAnnotationPanel.value = true
}

// Close annotation panel
function closeAnnotationPanel() {
  showAnnotationPanel.value = false
  annotationTargetImage.value = null
}

// Refresh likes/claims for an image
async function refreshImageStatus(fileId: number) {
  try {
    const likes = await $fetch(`/api/galleries/${galleryId.value}/images/${fileId}/likes`)
    imageLikes.value[fileId] = likes.length
    
    const claims = await $fetch(`/api/galleries/${galleryId.value}/images/${fileId}/claims`)
    if (claims.length > 0) {
      imageClaims.value[fileId] = { status: claims[0].status, id: claims[0].id }
    } else {
      imageClaims.value[fileId] = null
    }
  } catch (err) {
    console.error('Failed to refresh image status:', err)
  }
}

// Preview URL helper
function getPreviewUrl(fileId: number, size: number = 512): string {
  return `/api/files/preview-proxy/${fileId}?size=${size}`
}

function getLargePreviewUrl(fileId: number): string {
  return `/api/files/preview-proxy/${fileId}?size=1080`
}

// Current image
const currentImage = computed(() => {
  if (images.value.length === 0) return null
  return images.value[currentImageIndex.value]
})

// Navigate to previous image
function prevImage() {
  if (currentImageIndex.value > 0) {
    currentImageIndex.value--
  }
}

// Navigate to next image
function nextImage() {
  if (currentImageIndex.value < images.value.length - 1) {
    currentImageIndex.value++
  }
}

// Open modal for specific image
function openImage(index: number) {
  currentImageIndex.value = index
  showModal.value = true
}

// Close modal
function closeModal() {
  showModal.value = false
}

// Open large preview
function openLargePreview() {
  showLargePreview.value = true
}

// Close large preview
function closeLargePreview() {
  showLargePreview.value = false
}

// Handle slider input
function handleColumnInputChange(event: Event) {
  const target = event.target as HTMLInputElement
  setColumnCount(parseInt(target.value, 10))
}

// Keyboard navigation
function handleKeydown(e: KeyboardEvent) {
  if (!showModal.value) return
  
  switch (e.key) {
    case 'ArrowLeft':
      prevImage()
      break
    case 'ArrowRight':
      nextImage()
      break
    case 'Escape':
      closeModal()
      break
  }
}

// Fetch gallery data
async function fetchGallery() {
  loading.value = true
  error.value = null
  try {
    const data = await $fetch(`/api/galleries/${galleryId.value}`)
    gallery.value = data
    images.value = data.images || []
    // Hydrate like/claim status for all images on load
    await refreshAllImageStatuses()
    // Deep link: /gallery/:id?file=<fileId> opens on that image. Used by the guest
    // Search Artwork page so a result lands on the artwork, not the gallery top.
    applyFileQuery()
  } catch (e: any) {
    error.value = e.message || 'Failed to load gallery'
  } finally {
    loading.value = false
  }
}

// Resolve ?file=<fileId> against the loaded images. The query is stripped once
// applied so a refresh does not re-jump the viewer, and an id that is not in this
// gallery is ignored rather than erroring.
function applyFileQuery() {
  const raw = route.query.file
  if (!raw) return

  const targetFileId = Number(Array.isArray(raw) ? raw[0] : raw)
  if (!Number.isFinite(targetFileId)) return

  const index = images.value.findIndex((img: any) => img.fileId === targetFileId)
  if (index >= 0) {
    currentImageIndex.value = index
  }
}

// Fetch likes and claims for all images (in parallel, tolerant of failures)
async function refreshAllImageStatuses() {
  const results = await Promise.allSettled(
    images.value.map(image => refreshImageStatus(image.fileId))
  )
  const failed = results.filter(r => r.status === 'rejected')
  if (failed.length > 0) {
    console.warn(`[gallery] Failed to refresh status for ${failed.length} image(s)`)
  }
}

// Watch for route changes
watch(() => galleryId.value, () => {
  if (galleryId.value) {
    fetchGallery()
  }
})

// Lifecycle
onMounted(() => {
  document.addEventListener('keydown', handleKeydown)
  if (galleryId.value) {
    fetchGallery()
  }
})

onUnmounted(() => {
  document.removeEventListener('keydown', handleKeydown)
})

// Format date
function formatDate(dateStr: string): string {
  const date = new Date(dateStr)
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
}

// Get main caption (isMain: true) for an image, fallback to first caption
function getImageMainCaption(captions: any[]): string | null {
  if (!captions?.length) return null
  const main = captions.find((c: any) => c.isMain)
  return main?.caption || (captions[0]?.caption || null)
}

</script>

<template>
  <div class="min-h-screen bg-background">
    <!-- Header -->
    <div class="border-b bg-card/50 backdrop-blur">
      <div class="px-6 py-4">
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-4">
            <!-- "Back to Galleries" link — hidden for guests (they use sidebar navigation) -->
            <NuxtLink v-if="!isGuest" to="/galleries" class="flex items-center gap-2 text-muted-foreground hover:text-foreground transition-colors">
              <ArrowLeft class="w-4 h-4" />
              <span>Back to Galleries</span>
            </NuxtLink>
            <div class="h-6 w-px bg-border" />
            <div>
              <h1 class="text-xl font-semibold">{{ gallery?.name || 'Loading...' }}</h1>
              <p v-if="gallery" class="text-sm text-muted-foreground">
                {{ images.length }} images • {{ formatDate(gallery.createdAt) }}
              </p>
            </div>
          </div>
          
          <!-- Column Count Slider -->
          <div class="flex items-center gap-3">
            <LayoutGrid class="w-4 h-4 text-muted-foreground" />
            <input
              type="range"
              min="1"
              max="6"
              :value="columnCount"
              @input="handleColumnInputChange"
              class="w-28 accent-primary"
            />
            <span class="text-sm font-medium w-5 text-right">{{ columnCount }}</span>
          </div>
        </div>
      </div>
    </div>

    <!-- Error Alert -->
    <div v-if="error" class="mx-6 mt-4 p-4 bg-destructive/10 border border-destructive rounded-lg">
      <p class="text-destructive">{{ error }}</p>
    </div>

    <!-- Main Content -->
    <div class="p-6">
      <!-- Loading State -->
      <div v-if="loading" class="flex items-center justify-center py-20">
        <Loader2 class="w-8 h-8 animate-spin text-muted-foreground" />
      </div>

      <!-- Empty State -->
      <div v-else-if="!loading && images.length === 0" class="text-center py-20 text-muted-foreground">
        <ImageIcon class="w-16 h-16 mx-auto mb-4 opacity-50" />
        <p class="text-lg font-medium">No images yet</p>
        <p class="text-sm mt-1">This gallery is empty.</p>
      </div>

      <!-- Card Grid View (Dynamic Columns) -->
      <div v-else class="w-full max-w-none">
        <div :style="{ gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))` }" class="grid gap-6">
          <div
            v-for="(image, index) in images"
            :key="image.id"
            class="group cursor-pointer rounded-xl overflow-hidden bg-card border shadow-sm hover:shadow-md transition-shadow flex flex-col"
            @click="openImage(index)"
            @mouseenter="isHovering = image.fileId"
            @mouseleave="isHovering = null"
          >
            <div class="aspect-square overflow-hidden flex-shrink-0 relative">
              <img
                :src="getPreviewUrl(image.fileId, 512)"
                :alt="image.captions?.[0]?.caption"
                class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
              />
              <!-- Per-button overlay visibility:
                   - Like bubble: always visible when liked, otherwise on hover
                   - Claim bubble: visible when claim is pending/claimed, otherwise on hover
                   - Message bubble: only on hover
                   Default (no hover): bubbles align left; on hover the full row
                   (like + claim + message) lays out from the same left anchor -->
              <div class="absolute bottom-2 left-2 right-2 flex items-center justify-start gap-1">
                <!-- Like bubble -->
                <div
                  v-show="imageLikes[image.fileId] || isHovering === image.fileId"
                  class="transition-opacity"
                  @click.stop
                >
                  <LikeButton
                    :gallery-id="galleryId"
                    :file-id="image.fileId"
                    @update="refreshImageStatus(image.fileId)"
                  />
                </div>
                <!-- Claim bubble -->
                <div
                  v-show="imageClaims[image.fileId]?.status || isHovering === image.fileId"
                  class="transition-opacity"
                  @click.stop
                >
                  <ClaimButton
                    :gallery-id="galleryId"
                    :file-id="image.fileId"
                    :claim-status="imageClaims[image.fileId]?.status || null"
                    @update="refreshImageStatus(image.fileId)"
                  />
                </div>
                <!-- Message bubble — matches Like/Claim pill geometry -->
                <button
                  v-show="isHovering === image.fileId"
                  class="inline-flex items-center gap-1 rounded-full border border-input bg-background px-2 py-1 text-xs font-medium text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 cursor-pointer"
                  @click.stop="openAnnotationPanel(image)"
                  title="Open annotation chat"
                >
                  <MessageSquare class="w-4 h-4" />
                </button>
              </div>
            </div>
            <div class="p-4 flex flex-col flex-1">
              <p v-if="getImageMainCaption(image.captions)" class="text-sm text-muted-foreground mt-1">
                {{ getImageMainCaption(image.captions) }}
              </p>
              <p v-else-if="image.description" class="text-sm text-muted-foreground mt-1">
                "{{ image.description }}"
              </p>
              <p v-else class="text-sm text-muted-foreground mt-1">
                No description available
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Image Modal Overlay -->
    <Teleport to="body">
      <Transition name="modal">
        <div v-if="showModal" class="fixed inset-0 z-50 bg-black/80 flex items-center justify-center" @click="closeModal">
          <!-- Close button -->
          <button
            class="absolute top-4 right-4 z-10 p-2 rounded-full bg-black/50 text-white hover:bg-black/70 transition-colors"
            @click.stop="closeModal"
          >
            <X class="w-6 h-6" />
          </button>

          <!-- Content wrapper -->
          <div
            class="relative max-w-6xl max-h-full p-4 flex flex-col items-center"
            @click.stop
          >
            <!-- Navigation -->
            <div class="flex items-center justify-between w-full mb-4">
              <button
                class="p-2 rounded-full bg-black/50 text-white hover:bg-black/70 transition-colors disabled:opacity-50"
                :disabled="currentImageIndex === 0"
                @click.stop="prevImage"
              >
                <ChevronLeft class="w-6 h-6" />
              </button>
              
              <span class="text-white text-sm">
                {{ currentImageIndex + 1 }} / {{ images.length }}
              </span>

              <button
                class="p-2 rounded-full bg-black/50 text-white hover:bg-black/70 transition-colors disabled:opacity-50"
                :disabled="currentImageIndex === images.length - 1"
                @click.stop="nextImage"
              >
                <ChevronRight class="w-6 h-6" />
              </button>
            </div>

            <!-- Main Image and Info Container -->
            <div class="relative flex-1 flex flex-col items-center w-full max-h-[90vh] overflow-y-auto">
              <!-- Main Image -->
              <div class="relative w-full flex items-center justify-center">
                <img
                  v-if="currentImage"
                  :src="getLargePreviewUrl(currentImage.fileId)"
                  :alt="currentImage.captions?.[0]?.caption || currentImage.fileName || ''"
                  class="max-w-full max-h-[80vh] object-contain rounded-lg cursor-zoom-in"
                  @click="openLargePreview"
                />
              </div>

              <!-- Description and Thumbnails Card -->
              <div v-if="currentImage" class="w-full mt-4 bg-white/10 backdrop-blur-sm rounded-xl p-4">
                <!-- Image Info -->
                <div class="text-center">
                  <p v-if="getImageMainCaption(currentImage.captions)" class="text-sm text-white/80 mt-2">
                    {{ getImageMainCaption(currentImage.captions) }}
                  </p>
                  <p v-else-if="currentImage.description" class="text-sm text-white/80 mt-2">
                    "{{ currentImage.description }}"
                  </p>
                </div>

                <!-- Thin Line Separator -->
                <div class="mt-4 mb-4 border-t border-white/20"></div>

                <!-- Thumbnails -->
                <div class="flex gap-2 overflow-x-auto pb-2 px-1">
                  <button
                    v-for="(image, index) in images"
                    :key="image.id"
                    class="flex-shrink-0 w-16 h-16 rounded-md overflow-hidden border-2 transition-colors"
                    :class="index === currentImageIndex ? 'border-white' : 'border-transparent'"
                    @click.stop="currentImageIndex = index"
                  >
                    <img
                      :src="getPreviewUrl(image.fileId, 100)"
                      alt=""
                      class="w-full h-full object-cover"
                    />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>

    <!-- Large Preview Modal -->
    <Teleport to="body">
      <Transition name="modal">
        <div v-if="showLargePreview" class="fixed inset-0 z-[60] bg-black/95 flex items-center justify-center" @click="closeLargePreview">
          <button
            class="absolute top-4 right-4 z-10 p-2 rounded-full bg-black/50 text-white hover:bg-black/70 transition-colors"
            @click.stop="closeLargePreview"
          >
            <X class="w-6 h-6" />
          </button>

          <div class="relative max-w-7xl max-h-full p-4 flex flex-col items-center" @click.stop>
            <img
              v-if="currentImage"
              :src="getLargePreviewUrl(currentImage.fileId)"
              :alt="currentImage.caption || currentImage.fileName || ''"
              class="max-w-full max-h-[90vh] object-contain rounded-lg"
            />
            
            <div v-if="currentImage" class="mt-4 text-center text-white max-w-2xl">
              <h3 class="font-medium">{{ currentImage.fileName }}</h3>
              <p v-if="getImageMainCaption(currentImage.captions)" class="text-sm text-white/80 mt-1">
                {{ getImageMainCaption(currentImage.captions) }}
              </p>
              <p v-else-if="currentImage.description" class="text-sm text-white/80 mt-1">
                "{{ currentImage.description }}"
              </p>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>

    <!-- Annotation Panel -->
    <AnnotationPanel
      v-if="showAnnotationPanel && annotationTargetImage"
      :gallery-id="galleryId"
      :image-id="annotationTargetImage.fileId"
      :file-name="annotationTargetImage.fileName"
      :is-open="showAnnotationPanel"
      @close="closeAnnotationPanel"
    />
  </div>
</template>

<style scoped>
.modal-enter-active,
.modal-leave-active {
  transition: opacity 0.2s ease;
}

.modal-enter-from,
.modal-leave-to {
  opacity: 0;
}

.line-clamp-1 {
  display: -webkit-box;
  -webkit-line-clamp: 1;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.line-clamp-2 {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

/* Annotation button */
.annotation-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  background: rgba(0, 0, 0, 0.7);
  color: white;
  border: none;
  border-radius: 6px;
  cursor: pointer;
  transition: background 0.2s ease;
}

.annotation-btn:hover {
  background: rgba(0, 0, 0, 0.9);
}

.badge-count {
  position: absolute;
  top: -4px;
  right: -4px;
  background: #e74c3c;
  color: white;
  font-size: 10px;
  padding: 1px 4px;
  border-radius: 8px;
  min-width: 16px;
  text-align: center;
}
</style>
