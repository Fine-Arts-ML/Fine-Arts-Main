/**
 * Available Models API
 * Fetches available models from the OpenAI-compatible API endpoint.
 * Uses the shared AI settings (volume file → env → defaults), so the model
 * list reflects the host configured in App Settings → AI Settings.
 */

import { getAiSettings, buildModelsUrl } from '~/server/utils/aiSettings'

export default defineEventHandler(async (event) => {
  const aiSettings = await getAiSettings()
  const aiApiKey = aiSettings.apiKey
  const modelsUrl = buildModelsUrl(aiSettings)

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json'
    }
    
    if (aiApiKey) {
      headers['Authorization'] = `Bearer ${aiApiKey}`
    }

    const response: any = await $fetch(modelsUrl, {
      method: 'GET',
      headers
    })

    // Normalize response format (OpenAI-compatible)
    const models = response.data || response.models || []
    
    const normalizedModels = models.map((m: any) => ({
      id: m.id || m.model || '',
      name: m.id || m.model || '',
      object: m.object || 'model',
      ownedBy: m.owned_by || m.ownedBy || ''
    })).filter((m: any) => m.id)

    return {
      success: true,
      models: normalizedModels
    }
  } catch (error: any) {
    console.error('[available-models] Failed to fetch models:', error.message)
    
    // Return empty array with error info - don't throw, let the UI handle gracefully
    return {
      success: false,
      models: [],
      error: error.message || 'Failed to fetch models'
    }
  }
})
