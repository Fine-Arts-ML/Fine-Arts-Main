<script setup lang="ts">
import { ref, onMounted, computed } from 'vue'
import { useRAGSettings } from '~/composables/useRAGSettings'
import { useAuth } from '~/composables/useAuth'
import { Cpu, HardDrive, Zap, Loader2, AlertCircle, RefreshCw, Download, Database, Lock, Settings2, Fingerprint } from 'lucide-vue-next'

const { isAdmin, isAuthenticated } = useAuth()
const {
  selectedModel,
  maxCachedModels,
  cachedModelsCount,
  models,
  currentModelInfo,
  isLoading,
  error,
  loadSettings,
  switchModel,
  updateCacheConfig,
  evictUnusedModels,
  isInCache,
  downloadModel,
  rebuildIndex
} = useRAGSettings()

// Confirmation state for destructive actions
const showReindexConfirm = ref(false)
const showDownloadConfirm = ref(false)
const downloadingModel = ref<string | null>(null)
const reindexing = ref(false)

// ─── Reverse-image-search hash coverage ─────────────────────────────────────
// Reverse image search only matches files that already have perceptual hashes in
// bre_hashes. That table used to drift out of step with the folder scope, leaving
// files silently unsearchable — so coverage is surfaced here rather than
// discovered by an operator wondering why a search missed.
interface HashCoverage {
  configured: boolean
  inScope: number
  hashed: number
  failed: number
  missing: number
  coveragePercent: number
  needsAttention: boolean
}

const hashCoverage = ref<HashCoverage | null>(null)
const coverageLoading = ref(false)
const hashSyncing = ref(false)
const hashSyncResult = ref<{ updated: number; inserted: number; pruned: number; failed: number; hasMore: boolean } | null>(null)
const coverageError = ref<string | null>(null)

const coverageNeedsAttention = computed(() => hashCoverage.value?.needsAttention ?? false)

async function loadHashCoverage() {
  coverageLoading.value = true
  coverageError.value = null
  try {
    hashCoverage.value = await $fetch<HashCoverage>('/api/settings/rag-index/hash-coverage')
  } catch (e: any) {
    coverageError.value = e?.data?.message || e?.message || 'Could not load hash coverage'
  } finally {
    coverageLoading.value = false
  }
}

/**
 * Run one sync batch. The endpoint is chunked (default 25 files per call) because
 * hashing large originals is slow and memory-bound; `hasMore` tells the caller
 * whether another batch is needed.
 */
async function handleSyncHashes() {
  hashSyncing.value = true
  hashSyncResult.value = null
  try {
    const res = await $fetch<{
      processed: number
      inserted: string[]
      updated: string[]
      pruned: number
      failed: Array<{ file_id: string; file_name: string; reason: string }>
      hasMore: boolean
    }>('/api/settings/rag-index/sync-hashes', {
      method: 'POST',
      body: { limit: 25 },
    })

    hashSyncResult.value = {
      updated: res.updated.length,
      inserted: res.inserted.length,
      pruned: res.pruned,
      failed: res.failed.length,
      hasMore: res.hasMore,
    }

    // Refresh the counts so the badge reflects what just happened.
    await loadHashCoverage()
  } catch (e: any) {
    coverageError.value = e?.data?.message || e?.message || 'Hash sync failed'
  } finally {
    hashSyncing.value = false
  }
}

/**
 * Handle model download with confirmation.
 */
async function handleDownloadModel() {
  downloadingModel.value = 'qwen3-0.6b'
  try {
    await downloadModel('qwen3-0.6b', 'https://huggingface.co/Qwen/Qwen3-Embedding-0.6B')
    showDownloadConfirm.value = false
  } catch {
    // Error is handled by the composable
  } finally {
    downloadingModel.value = null
  }
}

/**
 * Handle TF-IDF index rebuild with confirmation.
 */
async function handleRebuildIndex() {
  reindexing.value = true
  try {
    await rebuildIndex()
    showReindexConfirm.value = false
  } catch {
    // Error is handled by the composable
  } finally {
    reindexing.value = false
  }
}

onMounted(() => {
  // Load RAG settings
  loadSettings()
  // Coverage is a cheap COUNT — safe to fetch on page load.
  loadHashCoverage()
})

definePageMeta({
  layout: 'default',
  middleware: 'admin',
})

useHead({
  title: 'RAG Search Settings - Art Management',
})
</script>

<template>
  <div class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-6">
    <div class="flex items-center justify-between mb-4">
      <div>
        <h2 class="text-lg font-semibold text-gray-900 dark:text-gray-100">RAG Search</h2>
        <p class="text-sm text-gray-500 dark:text-gray-400 mt-1">
          Configure semantic search settings. Models are loaded on demand from the shared volume. These settings apply globally to all users.
        </p>
      </div>
      <button
        @click="loadSettings"
        :disabled="isLoading"
        class="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors disabled:opacity-50"
        title="Refresh settings"
      >
        <RefreshCw :class="{ 'animate-spin': isLoading }" class="w-4 h-4 text-gray-600 dark:text-gray-400" />
      </button>
    </div>

    <!-- Error Message -->
    <div
      v-if="error"
      class="mb-4 p-3 bg-red-50 dark:bg-red-950 border border-red-200 dark:border-red-800 rounded-lg flex items-center gap-2 text-sm text-red-700 dark:text-red-300"
    >
      <AlertCircle class="w-4 h-4 flex-shrink-0" />
      {{ error }}
    </div>

    <!-- Max Cached Models -->
    <div class="mb-6">
      <label class="block text-sm font-medium text-gray-900 dark:text-gray-100 mb-2">
        Maximum Cached Models
      </label>
      <p class="text-xs text-gray-500 dark:text-gray-400 mb-2">
        Number of models to keep loaded in RAM simultaneously. Higher = faster switching but more RAM usage.
      </p>
      <div class="flex items-center gap-3">
        <input
          type="range"
          min="1"
          max="3"
          v-model.number="maxCachedModels"
          class="flex-1 h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer dark:bg-gray-700"
          @change="updateCacheConfig(maxCachedModels)"
        />
        <div class="flex items-center gap-2 min-w-[120px] justify-end">
          <button
            class="w-8 h-8 flex items-center justify-center rounded bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors disabled:opacity-50"
            :disabled="maxCachedModels <= 1 || isLoading"
            @click="updateCacheConfig(maxCachedModels - 1)"
          >
            −
          </button>
          <span class="font-mono text-lg font-bold w-6 text-center text-gray-900 dark:text-gray-100">{{ maxCachedModels }}</span>
          <button
            class="w-8 h-8 flex items-center justify-center rounded bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors disabled:opacity-50"
            :disabled="maxCachedModels >= 3 || isLoading"
            @click="updateCacheConfig(maxCachedModels + 1)"
          >
            +
          </button>
        </div>
      </div>
      <!-- RAM Estimate -->
      <div class="mt-2 text-xs text-gray-500 dark:text-gray-400 flex items-center gap-1">
        <HardDrive class="w-3 h-3" />
        Estimated RAM: ~{{ maxCachedModels * 2 }}GB (based on ~2GB per model)
      </div>
    </div>

    <!-- Available Models -->
    <div>
      <h3 class="text-sm font-medium text-gray-900 dark:text-gray-100 mb-3">Available Models</h3>
      <p class="text-xs text-gray-500 dark:text-gray-400 mb-3">
        Models are discovered from the shared volume. Add model folders to make them available.
      </p>
      
      <!-- Loading State -->
      <div v-if="isLoading && models.length === 0" class="flex items-center justify-center py-8">
        <Loader2 class="w-6 h-6 animate-spin text-gray-400" />
      </div>

      <!-- Model Selection -->
      <div v-else class="space-y-3">
        <label
          v-for="model in models"
          :key="model.id"
          class="flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-all"
          :class="selectedModel === model.id
            ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/50 ring-1 ring-blue-500'
            : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600'"
          @click="switchModel(model.id)"
        >
          <input
            type="radio"
            :value="model.id"
            v-model="selectedModel"
            class="sr-only"
            @change="switchModel(model.id)"
            :disabled="isLoading"
          />
          <div class="flex-1 min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="font-medium text-gray-900 dark:text-gray-100">{{ model.name }}</span>
              <span v-if="model.id === selectedModel" class="px-2 py-0.5 bg-blue-600 text-white text-xs rounded-full">Current</span>
              <span v-if="isInCache(model.id)" class="px-2 py-0.5 bg-green-100 dark:bg-green-900 text-green-700 dark:text-green-300 text-xs rounded-full flex items-center gap-1">
                <Cpu class="w-3 h-3" />
                Cached
              </span>
              <span v-else class="px-2 py-0.5 bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400 text-xs rounded-full">Not Loaded</span>
            </div>
            <p class="text-sm text-gray-500 dark:text-gray-400 mt-1">
              {{ model.description }}
            </p>
            <div class="flex gap-3 mt-2 text-xs text-gray-400">
              <span v-if="model.params" class="flex items-center gap-1">
                <Zap class="w-3 h-3" />
                {{ model.params }} params
              </span>
              <span v-if="model.disk_size" class="flex items-center gap-1">
                <HardDrive class="w-3 h-3" />
                {{ model.disk_size }}
              </span>
              <span v-if="model.ram_usage" class="flex items-center gap-1">
                <Cpu class="w-3 h-3" />
                {{ model.ram_usage }}
              </span>
              <span v-if="model.load_time">~{{ model.load_time }}</span>
            </div>
          </div>
        </label>
      </div>

      <!-- Cache Info -->
      <div class="mt-4 p-3 bg-gray-50 dark:bg-gray-900 rounded-lg text-sm">
        <div class="flex items-center justify-between">
          <div>
            <p class="text-gray-600 dark:text-gray-400">
              <span class="font-medium">Current model:</span> {{ currentModelInfo?.name || 'Not set' }}
            </p>
            <p class="text-gray-600 dark:text-gray-400 mt-1">
              <span class="font-medium">Cache:</span> {{ cachedModelsCount }}/{{ maxCachedModels }} models loaded
            </p>
          </div>
          <button
            class="px-3 py-1.5 text-xs font-medium bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors disabled:opacity-50"
            :disabled="cachedModelsCount <= 1 || isLoading"
            @click="evictUnusedModels"
          >
            Evict Unused
          </button>
        </div>
      </div>

      <!-- Download Model Section -->
      <div class="mt-4 p-3 bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 rounded-lg text-sm">
        <div class="flex items-start gap-3">
          <Download class="w-5 h-5 text-blue-600 dark:text-blue-400 mt-0.5 flex-shrink-0" />
          <div class="flex-1">
            <h4 class="font-medium text-blue-900 dark:text-blue-200">Download Model</h4>
            <p class="text-xs text-blue-700 dark:text-blue-300 mt-1 mb-3">
              Download the default Qwen3-Embedding-0.6B model (~600MB). This is required for semantic search.
            </p>
            <button
              @click="showDownloadConfirm = true"
              :disabled="isLoading || downloadingModel !== null"
              class="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded transition-colors disabled:opacity-50 flex items-center gap-2"
            >
              <Download v-if="!downloadingModel" class="w-3 h-3" />
              <Loader2 v-else class="w-3 h-3 animate-spin" />
              {{ downloadingModel ? 'Downloading...' : 'Download Qwen3-0.6B' }}
            </button>
          </div>
        </div>
      </div>

      <!-- Reverse Image Search: Hash Coverage -->
      <div class="mt-4 p-3 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-lg text-sm">
        <div class="flex items-start gap-3">
          <Fingerprint class="w-5 h-5 text-emerald-600 dark:text-emerald-400 mt-0.5 flex-shrink-0" />
          <div class="flex-1">
            <div class="flex items-center justify-between gap-2">
              <h4 class="font-medium text-emerald-900 dark:text-emerald-200">Reverse Image Search Coverage</h4>

              <button
                @click="loadHashCoverage"
                :disabled="coverageLoading || hashSyncing"
                class="p-1 text-emerald-600 dark:text-emerald-400 hover:text-emerald-800 dark:hover:text-emerald-200 rounded transition-colors disabled:opacity-50"
                title="Refresh coverage"
              >
                <Loader2 v-if="coverageLoading" class="w-3.5 h-3.5 animate-spin" />
                <RefreshCw v-else class="w-3.5 h-3.5" />
              </button>

              
            </div>
            <p class="text-xs text-emerald-700 dark:text-emerald-300 mt-1 mb-3">
              Reverse image search can only match files that already have perceptual hashes.
              Coverage shows how many files in the configured folders are searchable.
            </p>



            <!-- Counts -->
            <div v-if="hashCoverage && hashCoverage.configured" class="grid grid-cols-4 gap-2 mb-3 text-center">
              <div class="bg-white dark:bg-gray-800 rounded px-2 py-1.5">
                <div class="text-base font-semibold text-gray-900 dark:text-gray-100">{{ hashCoverage.inScope }}</div>
                <div class="text-[10px] text-gray-500 dark:text-gray-400 uppercase">In scope</div>
              </div>
              <div class="bg-white dark:bg-gray-800 rounded px-2 py-1.5">
                <div class="text-base font-semibold text-emerald-700 dark:text-emerald-400">{{ hashCoverage.hashed }}</div>
                <div class="text-[10px] text-gray-500 dark:text-gray-400 uppercase">Hashed</div>
              </div>
              <div class="bg-white dark:bg-gray-800 rounded px-2 py-1.5">
                <div class="text-base font-semibold text-amber-700 dark:text-amber-400">{{ hashCoverage.missing }}</div>
                <div class="text-[10px] text-gray-500 dark:text-gray-400 uppercase">Missing</div>
              </div>
              <div class="bg-white dark:bg-gray-800 rounded px-2 py-1.5">
                <div class="text-base font-semibold text-red-700 dark:text-red-400">{{ hashCoverage.failed }}</div>
                <div class="text-[10px] text-gray-500 dark:text-gray-400 uppercase">Failed</div>
              </div>
            </div>

            <div v-else-if="hashCoverage && !hashCoverage.configured" class="mb-3 text-xs text-amber-800 dark:text-amber-300">
              No folders configured in
              <NuxtLink to="/settings/app/browse" class="underline">App Settings → Browse</NuxtLink>.
              Coverage cannot be computed until at least one folder is selected.
            </div>

            <p v-if="hashCoverage?.configured" class="text-xs text-emerald-800 dark:text-emerald-300 mb-3">
              {{ hashCoverage.coveragePercent }}% of in-scope files are searchable.
            </p>
            <!-- Warning banner: only when something actually needs attention -->
            <div
              v-if="coverageNeedsAttention"
              class="mb-3 px-3 py-2 bg-amber-100 dark:bg-amber-900/40 border border-amber-300 dark:border-amber-700 rounded text-xs text-amber-900 dark:text-amber-200"
            >
              <strong>{{ hashCoverage?.missing ?? 0 }}</strong> file(s) have never been hashed and
              <strong>{{ hashCoverage?.failed ?? 0 }}</strong> failed. They will not appear in reverse
              image search until synced.
            </div>
            <div class="flex items-center gap-2">
              <button
                @click="handleSyncHashes"
                :disabled="hashSyncing || coverageLoading || (hashCoverage ? !hashCoverage.configured : false)"
                class="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium rounded transition-colors disabled:opacity-50 flex items-center gap-2"
              >
                <Fingerprint v-if="!hashSyncing" class="w-3 h-3" />
                <Loader2 v-else class="w-3 h-3 animate-spin" />
                {{ hashSyncing ? 'Syncing…' : 'Sync Hashes' }}
              </button>

              <span v-if="hashSyncResult" class="text-xs text-emerald-800 dark:text-emerald-300">
                {{ hashSyncResult.inserted }} new, {{ hashSyncResult.updated }} updated,
                {{ hashSyncResult.pruned }} pruned<template v-if="hashSyncResult.failed">,
                {{ hashSyncResult.failed }} failed</template>
                <template v-if="hashSyncResult.hasMore"> — more available, run again</template>
              </span>
            </div>

            <p v-if="coverageError" class="mt-2 text-xs text-red-700 dark:text-red-400">{{ coverageError }}</p>
          </div>
        </div>
      </div>

      <!-- Re-index Section -->
      <div class="mt-4 p-3 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-lg text-sm">
        <div class="flex items-start gap-3">
          <Database class="w-5 h-5 text-amber-600 dark:text-amber-400 mt-0.5 flex-shrink-0" />
          <div class="flex-1">
            <h4 class="font-medium text-amber-900 dark:text-amber-200">Rebuild TF-IDF Index</h4>
            <p class="text-xs text-amber-700 dark:text-amber-300 mt-1 mb-3">
              Rebuild the TF-IDF embeddings from scratch. This will re-process all files and may take some time.
            </p>
            <button
              @click="showReindexConfirm = true"
              :disabled="isLoading || reindexing"
              class="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium rounded transition-colors disabled:opacity-50 flex items-center gap-2"
            >
              <Database v-if="!reindexing" class="w-3 h-3" />
              <Loader2 v-else class="w-3 h-3 animate-spin" />
              {{ reindexing ? 'Rebuilding...' : 'Rebuild Index' }}
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Download Confirmation Modal -->
    <Teleport to="body">
      <div v-if="showDownloadConfirm" class="fixed inset-0 z-[60] flex items-center justify-center bg-black/50">
        <div class="bg-white dark:bg-gray-800 rounded-lg shadow-xl p-6 max-w-md w-full mx-4">
          <h3 class="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-2">Download Model</h3>
          <p class="text-sm text-gray-600 dark:text-gray-400 mb-4">
            This will download the Qwen3-Embedding-0.6B model from HuggingFace. The download is approximately 600MB and may take several minutes.
          </p>
          <div class="flex justify-end gap-3">
            <button
              @click="showDownloadConfirm = false"
              class="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-700 rounded hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors"
              :disabled="downloadingModel !== null"
            >
              Cancel
            </button>
            <button
              @click="handleDownloadModel"
              class="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded hover:bg-blue-700 transition-colors flex items-center gap-2"
              :disabled="downloadingModel !== null"
            >
              <Loader2 v-if="downloadingModel" class="w-4 h-4 animate-spin" />
              <Download v-else class="w-4 h-4" />
              {{ downloadingModel ? 'Downloading...' : 'Download' }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- Re-index Confirmation Modal -->
    <Teleport to="body">
      <div v-if="showReindexConfirm" class="fixed inset-0 z-[60] flex items-center justify-center bg-black/50">
        <div class="bg-white dark:bg-gray-800 rounded-lg shadow-xl p-6 max-w-md w-full mx-4">
          <h3 class="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-2">Rebuild TF-IDF Index</h3>
          <p class="text-sm text-gray-600 dark:text-gray-400 mb-4">
            Are you sure? This will rebuild all TF-IDF embeddings from scratch. This process may take some time depending on the number of files.
          </p>
          <div class="flex justify-end gap-3">
            <button
              @click="showReindexConfirm = false"
              class="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-700 rounded hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors"
              :disabled="reindexing"
            >
              Cancel
            </button>
            <button
              @click="handleRebuildIndex"
              class="px-4 py-2 text-sm font-medium text-white bg-amber-600 rounded hover:bg-amber-700 transition-colors flex items-center gap-2"
              :disabled="reindexing"
            >
              <Loader2 v-if="reindexing" class="w-4 h-4 animate-spin" />
              <Database v-else class="w-3 h-3" />
              {{ reindexing ? 'Rebuilding...' : 'Rebuild' }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>
