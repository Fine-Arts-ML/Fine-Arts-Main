/**
 * Get AI (LLM) server settings.
 * Admin only. Returns the effective configuration (volume file → env → defaults).
 * The API key is masked for display; the full value is only ever written, never read back.
 */

import { getAiSettings, buildChatCompletionsUrl, buildModelsUrl } from '~/server/utils/aiSettings'

export default defineEventHandler(async (event) => {
  const user = event.context.user as any
  if (!user || user.role !== 'admin') {
    throw createError({ statusCode: 403, statusMessage: 'Admin access required' })
  }

  const settings = await getAiSettings()

  return {
    host: settings.host,
    port: settings.port,
    useHttps: settings.useHttps,
    apiPath: settings.apiPath,
    model: settings.model,
    // Masked: only indicate whether a key is configured.
    hasApiKey: settings.apiKey.length > 0,
    maxTokens: settings.maxTokens,
    temperature: settings.temperature,
    // Derived display values
    chatCompletionsUrl: buildChatCompletionsUrl(settings),
    modelsUrl: buildModelsUrl(settings),
  }
})
