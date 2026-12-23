<!--
  Search Artwork — guest natural-language search.

  Scoped to the galleries this guest has been granted, enforced server-side by
  POST /api/galleries/search (which resolves access via guestScope and passes a
  file-id allow-list to the RAG service). The client never decides what is visible.

  Reuses useRagSearch() rather than duplicating it: the observer re-arming, offset
  bookkeeping and threshold threading are the awkward parts, and a second copy is
  how two surfaces come to disagree. See plans/guest-artwork-search.md.
-->
<template>
  <div class="p-6 max-w-[1440px] mx-auto">
    <PageHeader
      title="Search Artwork"
      description="Describe what you're looking for in plain language."
      :icon="Search"
    />

    <!-- Below-threshold notice: the sidebar hides the link, so a direct URL lands here -->
    <div
      v-if="!searchAvailable && !galleriesLoading"
      class="bg-card border border-border rounded-xl p-8 text-center"
    >
      <div class="w-14 h-14 mx-auto rounded-full bg-muted flex items-center justify-center mb-4">
        <SearchX class="w-7 h-7 text-muted-foreground" />
      </div>
      <h2 class="text-lg font-semibold text-foreground mb-2">Search isn't available yet</h2>
      <p class="text-sm text-muted-foreground max-w-md mx-auto">
        Natural-language search opens once you have access to more than one gallery, or more
        than {{ GUEST_SEARCH.MIN_FILES }} artworks. Browse your galleries in the meantime.
      </p>
      <NuxtLink
        to="/guest"
        class="inline-flex items-center gap-2 mt-6 h-10 px-4 rounded-md border border-input bg-background text-sm font-medium hover:bg-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <GalleryVertical class="w-4 h-4" />
        Browse Galleries
      </NuxtLink>
    </div>

    <!-- No gallery access at all -->
    <div
      v-else-if="!galleriesLoading && galleries.length === 0"
      class="bg-card border border-border rounded-xl p-8 text-center"
    >
      <div class="w-14 h-14 mx-auto rounded-full bg-muted flex items-center justify-center mb-4">
        <EyeOff class="w-7 h-7 text-muted-foreground" />
      </div>
      <h2 class="text-lg font-semibold text-foreground mb-2">No Galleries Available</h2>
      <p class="text-sm text-muted-foreground max-w-md mx-auto">
        You don't have access to any galleries yet. Please contact the administrator to request access.
      </p>
    </div>

    <template v-else>
      <!-- Filter bar: gallery scope + query -->
      <div class="bg-card border border-border rounded-lg p-4 mb-6">
        <div class="flex flex-col sm:flex-row gap-3">
          <div class="relative sm:w-64 flex-shrink-0">
            <label for="gallery-filter" class="sr-only">Gallery</label>
            <select
              id="gallery-filter"
              v-model="selectedGalleryId"
              @change="handleGalleryChange"
              class="w-full h-10 pl-3 pr-8 rounded-md border border-input bg-background text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option :value="null">All my galleries</option>
              <option v-for="g in galleries" :key="g.id" :value="g.id">
                {{ g.name }} ({{ g.imageCount ?? 0 }})
              </option>
            </select>
            <ChevronDown class="absolute right-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
          </div>

          <div class="relative flex-1">
            <Search class="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <input
              id="search-query"
              v-model="query"
              type="text"
              placeholder="e.g. soft watercolour landscape at dusk"
              class="w-full h-10 pl-9 pr-3 rounded-md border border-input bg-background text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              @keyup.enter="runSearch"
            />
          </div>

          <Button @click="runSearch" :disabled="isLoading || !query.trim()">
            <Loader2 v-if="isLoading" class="w-4 h-4 mr-2 animate-spin" />
            <Search v-else class="w-4 h-4 mr-2" />
            {{ isLoading ? 'Searching…' : 'Search' }}
          </Button>

          <Button
            v-if="results.length > 0 || error"
            variant="outline"
            @click="clearAll"
          >
            Clear
          </Button>
        </div>

        <!-- Result count -->
        <p v-if="hasSearched && !error && totalMatching > 0" class="mt-3 text-xs text-muted-foreground">
          {{ totalMatching }} {{ totalMatching === 1 ? 'match' : 'matches' }} across
          {{ searchableFileCount }} searchable {{ searchableFileCount === 1 ? 'artwork' : 'artworks' }}
          <span v-if="queryTimeMs"> · {{ (queryTimeMs / 1000).toFixed(2) }}s</span>
        </p>
      </div>

      <!-- Error -->
      <div
        v-if="error"
        class="mb-4 p-4 bg-destructive/10 border border-destructive rounded-lg flex items-start gap-3"
      >
        <AlertCircle class="w-5 h-5 text-destructive flex-shrink-0 mt-0.5" />
        <div>
          <p class="font-medium text-destructive">{{ error }}</p>
          <p v-if="error.includes('RAG service')" class="text-sm text-destructive/80 mt-1">
            The search service is not responding. Please try again shortly.
          </p>
        </div>
      </div>

      <!-- No matches above threshold -->
      <div
        v-else-if="hasSearched && !isLoading && query.trim() && totalMatching === 0 && results.length === 0"
        class="mb-4 p-4 bg-yellow-50 dark:bg-yellow-950/30 border border-yellow-200 dark:border-yellow-800 rounded-lg flex items-start gap-3"
      >
        <AlertCircle class="w-5 h-5 text-yellow-600 dark:text-yellow-400 flex-shrink-0 mt-0.5" />
        <div>
          <p class="font-medium text-yellow-800 dark:text-yellow-300">No artwork matched your description</p>
          <p class="text-sm text-yellow-700 dark:text-yellow-400 mt-1">
            Try simpler terms, or describe what you can see — a colour, a mood, a subject.
          </p>
        </div>
      </div>

      <!-- Results -->
      <div v-if="results.length > 0" class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
        <button
          v-for="item in results"
          :key="item.fileId"
          type="button"
          class="group text-left bg-card border border-border rounded-lg overflow-hidden hover:shadow-md hover:border-primary/40 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          @click="openResult(item)"
        >
          <div class="aspect-square bg-muted overflow-hidden relative">
            <img
              :src="item.previewUrl || ''"
              :alt="item.caption || item.fileName"
              class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
              loading="lazy"
            />
            <span class="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-black/70 text-white text-xs font-medium">
              {{ formatSimilarity(item.similarity) }}
            </span>
          </div>
          <div class="p-3">
            <p class="text-sm text-foreground truncate" :title="item.caption || item.fileName">
              {{ item.caption || item.fileName }}
            </p>
            <p v-if="item.galleries.length" class="mt-1 text-xs text-muted-foreground truncate">
              {{ item.galleries.map(g => g.name).join(' · ') }}
            </p>
          </div>
        </button>
      </div>

      <!-- Skeleton while the first page loads -->
      <div v-else-if="isLoading" class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
        <div v-for="i in 8" :key="i" class="bg-card border border-border rounded-lg overflow-hidden animate-pulse">
          <div class="aspect-square bg-muted" />
          <div class="p-3"><div class="h-3 bg-muted rounded w-3/4" /></div>
        </div>
      </div>

      <!-- Initial empty state -->
      <div
        v-else-if="!hasSearched"
        class="text-center py-16 border-2 border-dashed border-border rounded-lg"
      >
        <Search class="w-12 h-12 mx-auto mb-4 text-muted-foreground opacity-50" />
        <p class="text-muted-foreground">Describe an artwork and we'll find a match.</p>
        <p class="text-xs text-muted-foreground mt-1">
          Searching {{ searchableFileCount || '…' }} artworks you have access to.
        </p>
      </div>

      <!-- Infinite scroll tail -->
      <div v-if="hasMore" ref="sentinelRef" class="h-px w-full" />
      <div v-if="isLoadingMore" class="flex justify-center py-6">
        <Loader2 class="w-6 h-6 animate-spin text-muted-foreground" />
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, nextTick, onUnmounted } from 'vue'
import { Search, SearchX, EyeOff, Loader2, AlertCircle, ChevronDown, GalleryVertical } from 'lucide-vue-next'
import PageHeader from '~/components/PageHeader.vue'
import Button from '~/components/ui/Button.vue'
import { useAuth } from '~/composables/useAuth'
import { useRagSearch } from '~/composables/useRagSearch'
import { GUEST_SEARCH, isGuestSearchAvailable } from '~/lib/constants'
import { formatSimilarity } from '~/lib/searchFormat'

definePageMeta({ layout: 'default' })
useHead({ title: 'Search Artwork - Art Management' })

interface GuestGallery {
  id: number
  name: string
  imageCount?: number | null
}

interface ArtworkResult {
  fileId: number
  fileName: string
  similarity: number
  previewUrl: string | null
  galleries: Array<{ id: number; name: string }>
  caption: string | null
}

const router = useRouter()
const { isGuest } = useAuth()

// --- Galleries (drives the gate AND the filter dropdown) ---
const galleries = ref<GuestGallery[]>([])
const galleriesLoading = ref(true)
const selectedGalleryId = ref<number | null>(null)

const searchAvailable = computed(() => isGuestSearchAvailable(galleries.value))

async function fetchGalleries() {
  galleriesLoading.value = true
  try {
    // Already returns imageCount per gallery, so the gate needs no extra request.
    galleries.value = await $fetch<GuestGallery[]>('/api/galleries/my')
    // The combined count is known here, so the "searchable artwork" line can be
    // filled in without asking the search service anything.
    searchableFileCount.value = galleries.value.reduce(
      (sum, g) => sum + (Number(g.imageCount) || 0),
      0
    )
  } catch (e) {
    console.error('[search-artwork] Failed to load galleries:', e)
    galleries.value = []
  } finally {
    galleriesLoading.value = false
  }
}

// --- Search ---
// The composable's default transform targets the operator endpoint's legacy
// preview_url. This endpoint returns a derived previewUrl plus gallery metadata,
// so a transform adapts it to the same shape the template reads.
const search = useRagSearch({
  endpoint: '/api/galleries/search',
  transform: (raw: any, previewSize: number): ArtworkResult => ({
    fileId: Number(raw.fileId),
    fileName: raw.fileName || '',
    similarity: raw.similarity,
    previewUrl: raw.previewUrl || `/api/files/preview-proxy/${raw.fileId}?x=${previewSize}&y=${previewSize}`,
    galleries: raw.galleries || [],
    caption: raw.caption || null,
  }),
})

const results = computed<ArtworkResult[]>(() => search.results as unknown as ArtworkResult[])
const isLoading = computed(() => search.isLoading)
const isLoadingMore = computed(() => search.isLoadingMore)
const hasMore = computed(() => search.hasMore)
const totalMatching = computed(() => search.totalMatching)
const queryTimeMs = computed(() => search.queryTimeMs)

const query = ref('')
const hasSearched = ref(false)
const searchableFileCount = ref(0)
const error = ref<string | null>(null)

const SENTINEL_LIMIT = 24
const sentinelRef = ref<HTMLElement | null>(null)
let observer: IntersectionObserver | null = null

async function runSearch() {
  const q = query.value.trim()
  if (!q || isLoading.value) return

  error.value = null
  hasSearched.value = true

  try {
    await search.search(q, {
      top_k: SENTINEL_LIMIT,
      min_similarity: 0.25,
      galleryId: selectedGalleryId.value,
    })
  } catch (e: any) {
    error.value = e?.data?.statusMessage || e?.message || 'Search failed'
  }

  await nextTick()
  armObserver()
}

function handleGalleryChange() {
  // Changing scope invalidates the current result set.
  search.clearResults()
  hasSearched.value = false
  error.value = null
  // Re-scope the displayed count to the selected gallery. Derived from the gallery
  // list rather than a probe query — a probe would run a pointless search per change.
  if (selectedGalleryId.value !== null) {
    const g = galleries.value.find((x) => x.id === selectedGalleryId.value)
    searchableFileCount.value = g ? Number(g.imageCount) || 0 : 0
  } else {
    searchableFileCount.value = galleries.value.reduce(
      (sum, x) => sum + (Number(x.imageCount) || 0),
      0
    )
  }
  if (query.value.trim()) runSearch()
}

function clearAll() {
  query.value = ''
  search.clearResults()
  hasSearched.value = false
  error.value = null
}

function openResult(item: ArtworkResult) {
  // Deep-link into the gallery, opening on this specific image. The gallery id is
  // the first the caller can see for that file, already filtered server-side.
  const galleryId = item.galleries[0]?.id
  if (!galleryId) return
  router.push(`/gallery/${galleryId}?file=${item.fileId}`)
}

// --- Infinite scroll ---
// The observer must be RE-ARMED after every batch: an IntersectionObserver only
// fires on transitions, and the sentinel is still intersecting after rows are
// appended. Without recreating it the list stalls after page two.
function armObserver() {
  teardown()
  const el = sentinelRef.value
  if (!el || !hasMore.value) return

  observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting) && hasMore.value && !isLoadingMore.value) {
        loadMore()
      }
    },
    { root: null, rootMargin: '200px', threshold: 0 }
  )
  observer.observe(el)
}

async function loadMore() {
  try {
    await search.loadMore({ top_k: SENTINEL_LIMIT })
  } catch (e: any) {
    error.value = e?.data?.statusMessage || e?.message || 'Failed to load more results'
  }
  await nextTick()
  armObserver()
}

function teardown() {
  if (observer) {
    observer.disconnect()
    observer = null
  }
}

onMounted(async () => {
  await fetchGalleries()
})

onUnmounted(teardown)
</script>