/**
 * AI (LLM) server settings helper — file-backed via Docker volume.
 *
 * The LLM host configuration (endpoint, model, API key, max tokens,
 * temperature) is persisted to a JSON file on a mounted volume
 * (default: `/app/data/ai-settings.json`, override with AI_SETTINGS_FILE;
 * in local dev it falls back to `.data/ai-settings.json` in the project root).
 *
 * Precedence: volume file > environment variable (docker-compose) > default.
 * The volume file is re-read on every access (cheap, tiny file), so changes
 * made through the App Settings UI take effect immediately without a restart.
 */

import { promises as fs, accessSync, constants } from 'node:fs'
import path from 'node:path'

export interface AiSettings {
  /** Host/IP of the LLM server, e.g. 192.168.1.10 or llm.local */
  host: string
  /** Port of the LLM server, e.g. 8080 */
  port: number
  /** Use HTTPS for the LLM connection */
  useHttps: boolean
  /** Optional API path prefix (default: /v1 → chat endpoint /v1/chat/completions) */
  apiPath: string
  /** Model id sent in chat-completion payloads */
  model: string
  /** Optional bearer token / API key for the LLM host */
  apiKey: string
  /** Max tokens per generation */
  maxTokens: number
  /** Sampling temperature (0..2) */
  temperature: number
}

const DEFAULT_SETTINGS: AiSettings = {
  host: 'localhost',
  port: 8080,
  useHttps: false,
  apiPath: '/v1',
  model: '',
  apiKey: '',
  maxTokens: 3000,
  temperature: 0.1,
}

/** Path of the settings file on the mounted volume (dev fallback: project .data dir). */
export function getAiSettingsFile(): string {
  if (process.env.AI_SETTINGS_FILE) return process.env.AI_SETTINGS_FILE
  // In the container the volume is mounted at /app/data; in local dev that path
  // is typically not writable, so fall back to a git-ignored .data directory
  // (saveAiSettings creates it automatically).
  const containerPath = '/app/data/ai-settings.json'
  try {
    accessSync(path.dirname(containerPath), constants.W_OK)
    return containerPath
  } catch {
    return path.join(process.cwd(), '.data', 'ai-settings.json')
  }
}

/** Build the full chat-completions URL from host/port/protocol/apiPath. */
export function buildChatCompletionsUrl(s: Pick<AiSettings, 'host' | 'port' | 'useHttps' | 'apiPath'>): string {
  const protocol = s.useHttps ? 'https' : 'http'
  const apiPath = (s.apiPath || '/v1').replace(/\/+$/, '')
  return `${protocol}://${s.host}:${s.port}${apiPath}/chat/completions`
}

/** Build the models-list URL from host/port/protocol/apiPath. */
export function buildModelsUrl(s: Pick<AiSettings, 'host' | 'port' | 'useHttps' | 'apiPath'>): string {
  const protocol = s.useHttps ? 'https' : 'http'
  const apiPath = (s.apiPath || '/v1').replace(/\/+$/, '')
  return `${protocol}://${s.host}:${s.port}${apiPath}/models`
}

/** Parse a legacy full chat-completions URL into host/port/protocol parts. */
function parseEndpointUrl(url: string): Partial<AiSettings> | null {
  try {
    const u = new URL(url)
    const apiPath = u.pathname.replace(/\/v1\/chat\/completions\/?$/, '') || '/v1'
    return {
      host: u.hostname,
      port: u.port ? parseInt(u.port, 10) : (u.protocol === 'https:' ? 443 : 80),
      useHttps: u.protocol === 'https:',
      apiPath,
    }
  } catch {
    return null
  }
}

/** Resolve the effective AI settings (volume file → env → defaults). */
export async function getAiSettings(): Promise<AiSettings> {
  const settings: AiSettings = { ...DEFAULT_SETTINGS }

  // 1. Environment variable fallback (legacy docker configuration).
  //    AI_MODEL_ENDPOINT may be a full chat-completions URL.
  const envEndpoint = process.env.AI_MODEL_ENDPOINT
  if (envEndpoint) {
    const parsed = parseEndpointUrl(envEndpoint)
    if (parsed) Object.assign(settings, parsed)
  }
  if (process.env.AI_MODEL_NAME) settings.model = process.env.AI_MODEL_NAME
  if (process.env.AI_API_KEY !== undefined) settings.apiKey = process.env.AI_API_KEY || ''
  const envTokens = parseInt(process.env.AI_MAX_TOKENS || '', 10)
  if (!isNaN(envTokens) && envTokens > 0) settings.maxTokens = envTokens
  const envTemp = parseFloat(process.env.AI_TEMPERATURE || '')
  if (!isNaN(envTemp)) settings.temperature = envTemp

  // 2. Volume file overrides env (read fresh every time — tiny file).
  try {
    const raw = await fs.readFile(getAiSettingsFile(), 'utf-8')
    const stored = JSON.parse(raw)
    if (typeof stored.host === 'string' && stored.host) settings.host = stored.host
    if (typeof stored.port === 'number' && stored.port > 0) settings.port = stored.port
    if (typeof stored.useHttps === 'boolean') settings.useHttps = stored.useHttps
    if (typeof stored.apiPath === 'string' && stored.apiPath) settings.apiPath = stored.apiPath
    if (typeof stored.model === 'string') settings.model = stored.model
    if (typeof stored.apiKey === 'string') settings.apiKey = stored.apiKey
    if (typeof stored.maxTokens === 'number' && stored.maxTokens > 0) settings.maxTokens = stored.maxTokens
    if (typeof stored.temperature === 'number') settings.temperature = stored.temperature
  } catch (error: any) {
    if (error.code !== 'ENOENT') {
      console.warn('[aiSettings] Could not read settings file, using env fallback:', error.message)
    }
  }

  return settings
}

/**
 * Persist AI settings to the volume file (atomic write via temp file + rename).
 * Admin-only enforcement happens at the API layer.
 */
export async function saveAiSettings(partial: Partial<AiSettings>): Promise<AiSettings> {
  const current = await getAiSettings()
  const next: AiSettings = { ...current, ...partial }

  // Clamp/validate
  next.port = Math.max(1, Math.min(65535, Math.round(next.port)))
  next.maxTokens = Math.max(50, Math.min(60000, Math.round(next.maxTokens)))
  next.temperature = Math.max(0, Math.min(2, next.temperature))
  next.apiPath = (next.apiPath || '/v1').startsWith('/') ? next.apiPath : `/${next.apiPath}`

  const file = getAiSettingsFile()
  const dir = path.dirname(file)
  await fs.mkdir(dir, { recursive: true })

  const tmp = `${file}.tmp`
  await fs.writeFile(tmp, JSON.stringify(next, null, 2), 'utf-8')
  await fs.rename(tmp, file)

  return next
}
