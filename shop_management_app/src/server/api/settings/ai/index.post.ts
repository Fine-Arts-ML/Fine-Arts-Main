/**
 * Save AI (LLM) server settings.
 * Admin only. Persists to the volume-backed settings file
 * (AI_SETTINGS_FILE, default /app/data/ai-settings.json).
 *
 * Request body (all optional — only provided fields are updated):
 *   - host: string        LLM server address (IP or hostname)
 *   - port: number        LLM server port
 *   - useHttps: boolean   Use HTTPS
 *   - apiPath: string     API path prefix (default /v1)
 *   - model: string       Model id for chat completions
 *   - apiKey: string      Bearer token (write-only; omit to keep the current key)
 *   - maxTokens: number   Max tokens per generation
 *   - temperature: number Sampling temperature (0..2)
 */

import { saveAiSettings, getAiSettings, buildChatCompletionsUrl, buildModelsUrl } from '~/server/utils/aiSettings'

export default defineEventHandler(async (event) => {
  const user = event.context.user as any
  if (!user || user.role !== 'admin') {
    throw createError({ statusCode: 403, statusMessage: 'Admin access required' })
  }

  const body = await readBody(event)

  // Validate basic shapes
  if (body.host !== undefined && (typeof body.host !== 'string' || !body.host.trim())) {
    throw createError({ statusCode: 400, statusMessage: 'host must be a non-empty string' })
  }
  if (body.port !== undefined && (typeof body.port !== 'number' || body.port < 1 || body.port > 65535)) {
    throw createError({ statusCode: 400, statusMessage: 'port must be between 1 and 65535' })
  }
  if (body.maxTokens !== undefined && (typeof body.maxTokens !== 'number' || body.maxTokens < 50 || body.maxTokens > 60000)) {
    throw createError({ statusCode: 400, statusMessage: 'maxTokens must be between 50 and 60000' })
  }
  if (body.temperature !== undefined && (typeof body.temperature !== 'number' || body.temperature < 0 || body.temperature > 2)) {
    throw createError({ statusCode: 400, statusMessage: 'temperature must be between 0 and 2' })
  }

  // Only forward whitelisted fields; apiKey is write-only (omitted = keep current)
  const partial: Record<string, any> = {}
  if (body.host !== undefined) partial.host = body.host.trim()
  if (body.port !== undefined) partial.port = body.port
  if (body.useHttps !== undefined) partial.useHttps = Boolean(body.useHttps)
  if (body.apiPath !== undefined) partial.apiPath = body.apiPath
  if (body.model !== undefined) partial.model = String(body.model)
  if (body.apiKey !== undefined) partial.apiKey = String(body.apiKey)
  if (body.maxTokens !== undefined) partial.maxTokens = body.maxTokens
  if (body.temperature !== undefined) partial.temperature = body.temperature

  const saved = await saveAiSettings(partial)

  return {
    success: true,
    host: saved.host,
    port: saved.port,
    useHttps: saved.useHttps,
    apiPath: saved.apiPath,
    model: saved.model,
    hasApiKey: saved.apiKey.length > 0,
    maxTokens: saved.maxTokens,
    temperature: saved.temperature,
    chatCompletionsUrl: buildChatCompletionsUrl(saved),
    modelsUrl: buildModelsUrl(saved),
  }
})
