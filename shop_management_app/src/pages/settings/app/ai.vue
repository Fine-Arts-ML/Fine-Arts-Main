<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { useAuth } from '~/composables/useAuth'
import { Server, Key, Loader2, CheckCircle2, AlertCircle, Plug, Eye, EyeOff, RefreshCw } from 'lucide-vue-next'

const { isAdmin, isAuthenticated } = useAuth()

definePageMeta({
  layout: 'default',
  middleware: 'admin',
})

useHead({
  title: 'AI Settings - Art Management',
})

interface AiSettingsResponse {
  host: string
  port: number
  useHttps: boolean
  apiPath: string
  model: string
  hasApiKey: boolean
  maxTokens: number
  temperature: number
  chatCompletionsUrl: string
  modelsUrl: string
}

// Form state
const host = ref('')
const port = ref(8080)
const useHttps = ref(false)
const apiPath = ref('/v1')
const model = ref('')
const apiKey = ref('')
const maxTokens = ref(3000)
const temperature = ref(0.1)

// UI state
const isLoading = ref(false)
const isSaving = ref(false)
const isTesting = ref(false)
const hasApiKeyConfigured = ref(false)
const showApiKey = ref(false)
const loadError = ref('')
const saveMessage = ref<{ type: 'success' | 'error'; text: string } | null>(null)
const testMessage = ref<{ type: 'success' | 'error'; text: string } | null>(null)

// Available models (fetched from the configured LLM host)
const availableModels = ref<Array<{ id: string; name: string }>>([])
const isFetchingModels = ref(false)
const modelsError = ref('')

async function loadSettings() {
  isLoading.value = true
  loadError.value = ''
  try {
    const data = await $fetch<AiSettingsResponse>('/api/settings/ai', { method: 'GET' })
    host.value = data.host
    port.value = data.port
    useHttps.value = data.useHttps
    apiPath.value = data.apiPath
    model.value = data.model
    hasApiKeyConfigured.value = data.hasApiKey
    maxTokens.value = data.maxTokens
    temperature.value = data.temperature
    apiKey.value = '' // key is write-only; never read back
  } catch (error: any) {
    loadError.value = error.data?.statusMessage || error.message || 'Failed to load AI settings'
  } finally {
    isLoading.value = false
  }
}

async function saveSettings() {
  if (isSaving.value) return
  isSaving.value = true
  saveMessage.value = null
  try {
    const body: Record<string, any> = {
      host: host.value.trim(),
      port: port.value,
      useHttps: useHttps.value,
      apiPath: apiPath.value.trim() || '/v1',
      model: model.value.trim(),
      maxTokens: maxTokens.value,
      temperature: temperature.value,
    }
    // Only send the key when the admin actually typed a new one
    if (apiKey.value) {
      body.apiKey = apiKey.value
    }

    const data = await $fetch<AiSettingsResponse>('/api/settings/ai', {
      method: 'POST',
      body,
    })

    hasApiKeyConfigured.value = data.hasApiKey
    apiKey.value = ''
    model.value = data.model
    saveMessage.value = { type: 'success', text: 'AI settings saved. Changes apply immediately.' }
  } catch (error: any) {
    saveMessage.value = { type: 'error', text: error.data?.statusMessage || error.message || 'Failed to save AI settings' }
  } finally {
    isSaving.value = false
  }
}

async function fetchAvailableModels() {
  isFetchingModels.value = true
  modelsError.value = ''
  try {
    const result = await $fetch<{ success: boolean; models: Array<{ id: string; name: string }>; error?: string }>(
      '/api/settings/rag-index/available-models',
      { method: 'GET' }
    )
    if (result?.success) {
      availableModels.value = result.models || []
    } else {
      availableModels.value = []
      modelsError.value = result?.error || 'Could not reach the LLM host'
    }
  } catch (error: any) {
    availableModels.value = []
    modelsError.value = error.data?.statusMessage || error.message || 'Failed to fetch models'
  } finally {
    isFetchingModels.value = false
  }
}

async function testConnection() {
  if (isTesting.value) return
  isTesting.value = true
  testMessage.value = null
  try {
    const result = await $fetch<{ success: boolean; models: Array<{ id: string; name: string }>; error?: string }>(
      '/api/settings/rag-index/available-models',
      { method: 'GET' }
    )
    if (result?.success) {
      testMessage.value = {
        type: 'success',
        text: `Connection OK — ${result.models?.length ?? 0} model(s) available on the LLM host.`,
      }
      availableModels.value = result.models || []
      modelsError.value = ''
    } else {
      testMessage.value = { type: 'error', text: result?.error || 'Connection failed — no response from the LLM host.' }
    }
  } catch (error: any) {
    testMessage.value = { type: 'error', text: error.data?.statusMessage || error.message || 'Connection failed' }
  } finally {
    isTesting.value = false
  }
}

onMounted(() => {
  loadSettings()
})
</script>

<template>
  <div class="space-y-6">
    <!-- Header -->
    <div class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-6">
      <div class="flex items-center justify-between mb-2">
        <div class="flex items-center gap-2">
          <Server class="w-5 h-5 text-blue-500 dark:text-blue-400" />
          <h2 class="text-lg font-semibold text-gray-900 dark:text-gray-100">AI / LLM Server</h2>
        </div>
        <button
          @click="loadSettings"
          :disabled="isLoading"
          class="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors disabled:opacity-50"
          title="Reload settings"
        >
          <RefreshCw :class="{ 'animate-spin': isLoading }" class="w-4 h-4 text-gray-600 dark:text-gray-400" />
        </button>
      </div>
      <p class="text-sm text-gray-500 dark:text-gray-400">
        Configure the LLM host server used for tag and description generation
        (Tags & Descriptions Generator). Settings are stored on the app volume and
        apply immediately — no restart required. Environment variables
        (<code class="text-xs bg-gray-100 dark:bg-gray-700 px-1 rounded">AI_MODEL_ENDPOINT</code>,
        <code class="text-xs bg-gray-100 dark:bg-gray-700 px-1 rounded">AI_MODEL_NAME</code>,
        <code class="text-xs bg-gray-100 dark:bg-gray-700 px-1 rounded">AI_API_KEY</code>) act as fallback defaults.
      </p>
    </div>

    <!-- Access Denied for non-admin users -->
    <div v-if="isAuthenticated && !isAdmin" class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-6">
      <div class="flex items-center gap-3 text-gray-600 dark:text-gray-400">
        <AlertCircle class="w-8 h-8" />
        <div>
          <h3 class="text-lg font-medium">Access Denied</h3>
          <p class="text-sm">Only administrators can edit AI settings.</p>
        </div>
      </div>
    </div>

    <template v-if="isAdmin">
      <!-- Load error -->
      <div
        v-if="loadError"
        class="p-3 bg-red-50 dark:bg-red-950 border border-red-200 dark:border-red-800 rounded-lg flex items-center gap-2 text-sm text-red-700 dark:text-red-300"
      >
        <AlertCircle class="w-4 h-4 flex-shrink-0" />
        {{ loadError }}
      </div>

      <!-- Host configuration -->
      <div class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-6 space-y-5">
        <h3 class="text-sm font-semibold text-gray-900 dark:text-gray-100 uppercase tracking-wide">Host Server</h3>

        <div class="grid grid-cols-1 md:grid-cols-6 gap-4">
          <!-- Address (IP / hostname) -->
          <div class="md:col-span-3">
            <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">Server Address (IP or hostname)</label>
            <input
              v-model="host"
              type="text"
              placeholder="e.g. 192.168.1.10 or llm.local"
              class="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
            />
          </div>

          <!-- Port -->
          <div class="md:col-span-1">
            <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">Port</label>
            <input
              v-model.number="port"
              type="number"
              min="1"
              max="65535"
              class="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
            />
          </div>

          <!-- Protocol -->
          <div class="md:col-span-2">
            <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">Protocol</label>
            <div class="flex items-center gap-4 h-[38px]">
              <label class="flex items-center gap-2 cursor-pointer">
                <input v-model="useHttps" type="radio" :value="false" class="accent-blue-600" />
                <span class="text-sm text-gray-700 dark:text-gray-300">HTTP</span>
              </label>
              <label class="flex items-center gap-2 cursor-pointer">
                <input v-model="useHttps" type="radio" :value="true" class="accent-blue-600" />
                <span class="text-sm text-gray-700 dark:text-gray-300">HTTPS</span>
              </label>
            </div>
          </div>
        </div>

        <!-- API path -->
        <div>
          <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">API Path Prefix</label>
          <input
            v-model="apiPath"
            type="text"
            placeholder="/v1"
            class="w-full md:w-64 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
          />
          <p class="text-xs text-gray-500 mt-1">
            OpenAI-compatible path prefix. Chat requests go to
            <code class="bg-gray-100 dark:bg-gray-700 px-1 rounded">{{ useHttps ? 'https' : 'http' }}://{{ host || 'host' }}:{{ port }}{{ apiPath || '/v1' }}/chat/completions</code>
          </p>
        </div>

        <!-- API key -->
        <div>
          <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            <span class="flex items-center gap-1.5">
              <Key class="w-4 h-4" />
              API Key
              <span v-if="hasApiKeyConfigured" class="px-2 py-0.5 bg-green-100 dark:bg-green-900/50 text-green-700 dark:text-green-300 text-xs rounded-full font-normal">configured</span>
            </span>
          </label>
          <div class="relative">
            <input
              v-model="apiKey"
              :type="showApiKey ? 'text' : 'password'"
              :placeholder="hasApiKeyConfigured ? '•••••••••••• (stored — type to replace)' : 'Optional — leave empty if the server needs no key'"
              class="w-full px-3 py-2 pr-10 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
            />
            <button
              @click="showApiKey = !showApiKey"
              class="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300"
              :title="showApiKey ? 'Hide key' : 'Show key'"
            >
              <Eye v-if="showApiKey" class="w-4 h-4" />
              <EyeOff v-else class="w-4 h-4" />
            </button>
          </div>
          <p class="text-xs text-gray-500 mt-1">Sent as a Bearer token. Stored write-only on the app volume — it is never displayed again after saving.</p>
        </div>
      </div>

      <!-- Model configuration -->
      <div class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-6 space-y-5">
        <h3 class="text-sm font-semibold text-gray-900 dark:text-gray-100 uppercase tracking-wide">Model Defaults</h3>

        <!-- Model picker -->
        <div>
          <div class="flex items-center justify-between mb-2">
            <label class="block text-sm font-medium text-gray-700 dark:text-gray-300">Active Model</label>
            <button
              @click="fetchAvailableModels"
              :disabled="isFetchingModels"
              class="px-3 py-1.5 text-xs font-medium rounded-lg border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-50 flex items-center gap-1.5 transition-colors"
            >
              <Loader2 v-if="isFetchingModels" class="w-3 h-3 animate-spin" />
              <Plug v-else class="w-3 h-3" />
              {{ isFetchingModels ? 'Loading…' : 'Load models from server' }}
            </button>
          </div>
          <select
            v-model="model"
            class="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
          >
            <option value="">— Select a model —</option>
            <option v-if="model && !availableModels.some(m => m.id === model)" :value="model">{{ model }} (current)</option>
            <option v-for="m in availableModels" :key="m.id" :value="m.id">{{ m.name }}</option>
          </select>
          <p v-if="modelsError" class="text-xs text-red-500 mt-1">{{ modelsError }}</p>
          <p v-else-if="availableModels.length === 0" class="text-xs text-gray-500 mt-1">
            Use "Load models from server" to discover models on the configured LLM host, or type a model id below.
          </p>

          <!-- Manual model id fallback -->
          <div class="mt-3">
            <label class="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Or enter a model id manually</label>
            <input
              v-model="model"
              type="text"
              placeholder="e.g. qwen2.5-vl-7b-instruct"
              class="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
            />
          </div>
        </div>

        <!-- Generation defaults -->
        <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              Default Max Tokens: <span class="text-blue-600 dark:text-blue-400">{{ maxTokens }}</span>
            </label>
            <input
              v-model.number="maxTokens"
              type="number"
              min="50"
              max="60000"
              class="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
            />
            <p class="text-xs text-gray-500 mt-1">Default used when a generation request does not override it.</p>
          </div>
          <div>
            <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              Default Temperature: <span class="text-blue-600 dark:text-blue-400">{{ temperature }}</span>
            </label>
            <input
              v-model.number="temperature"
              type="range"
              min="0"
              max="2"
              step="0.1"
              class="w-full h-2 bg-gray-200 dark:bg-gray-700 rounded-lg appearance-none cursor-pointer accent-blue-600"
            />
            <div class="flex justify-between text-xs text-gray-500 mt-1">
              <span>0 (precise)</span>
              <span>2 (creative)</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Actions -->
      <div class="flex items-center gap-3">
        <button
          @click="saveSettings"
          :disabled="isSaving || isLoading"
          class="px-5 py-2.5 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 transition-colors"
        >
          <Loader2 v-if="isSaving" class="w-4 h-4 animate-spin" />
          <CheckCircle2 v-else class="w-4 h-4" />
          {{ isSaving ? 'Saving…' : 'Save Settings' }}
        </button>
        <button
          @click="testConnection"
          :disabled="isTesting"
          class="px-5 py-2.5 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 text-sm font-medium rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-50 flex items-center gap-2 transition-colors"
        >
          <Loader2 v-if="isTesting" class="w-4 h-4 animate-spin" />
          <Plug v-else class="w-4 h-4" />
          {{ isTesting ? 'Testing…' : 'Test Connection' }}
        </button>

        <span
          v-if="saveMessage"
          :class="saveMessage.type === 'success'
            ? 'text-green-600 dark:text-green-400'
            : 'text-red-600 dark:text-red-400'"
          class="text-sm flex items-center gap-1.5"
        >
          <CheckCircle2 v-if="saveMessage.type === 'success'" class="w-4 h-4" />
          <AlertCircle v-else class="w-4 h-4" />
          {{ saveMessage.text }}
        </span>
        <span
          v-if="testMessage"
          :class="testMessage.type === 'success'
            ? 'text-green-600 dark:text-green-400'
            : 'text-red-600 dark:text-red-400'"
          class="text-sm flex items-center gap-1.5"
        >
          <CheckCircle2 v-if="testMessage.type === 'success'" class="w-4 h-4" />
          <AlertCircle v-else class="w-4 h-4" />
          {{ testMessage.text }}
        </span>
      </div>
    </template>
  </div>
</template>
