/**
 * Generate Descriptions API
 * Calls OpenAI-compatible API directly from the Nuxt server to generate AI descriptions for images.
 * Eliminates the need for a Python microservice.
 *
 * AI host/model configuration comes from the shared AI settings
 * (volume file → env → defaults), editable in App Settings → AI Settings.
 *
 * Per-run options (max_sentences, temperature, max_tokens, thinking_enabled,
 * custom_prompt) are resolved through the shared `generationPrompts` util, which
 * is the same resolver the tags and captions endpoints use. Uses the drizzle
 * singleton instead of a `new Pool()` per file (that pool sat INSIDE the loop).
 */

import { $fetch } from 'ofetch'
import { eq } from 'drizzle-orm'
import { getAiSettings, buildChatCompletionsUrl } from '~/server/utils/aiSettings'
import {
  resolveRunLimits,
  buildSystemPrompt,
  buildUserInstruction,
  applyThinkingFlag,
} from '~/server/utils/generationPrompts'
import { db } from '~/lib/db'
import { ocFilecache } from '~/lib/nextcloud-schema'

export default defineEventHandler(async (event: any) => {
  // Get configuration from the shared AI settings (App Settings → AI Settings)
  const aiSettings = await getAiSettings()
  const aiEndpoint = buildChatCompletionsUrl(aiSettings)
  const aiModel = aiSettings.model
  const aiApiKey = aiSettings.apiKey

  // Nextcloud configuration
  const ncHost = process.env.NC_HOST || 'localhost'
  const ncPort = parseInt(process.env.NC_PORT || '8080')
  const ncAcc = process.env.NC_ACC || 'Tom'
  const ncPass = process.env.NC_PASS || ''

  // Read request body
  const body = await readBody(event)
  const {
    file_ids,
    max_tokens,
    temperature: reqTemperature,
    max_sentences,
    thinking_enabled,
    custom_prompt
  }: {
    file_ids: number[]
    max_tokens?: number
    temperature?: number
    max_sentences?: number
    thinking_enabled?: boolean
    custom_prompt?: string
  } = body

  // Validate inputs
  if (!file_ids || !Array.isArray(file_ids) || file_ids.length === 0) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid request: file_ids must be a non-empty array of numbers'
    })
  }

  if (!aiModel) {
    throw createError({
      statusCode: 500,
      statusMessage: 'AI model name is not configured. Please set it in App Settings → AI Settings (or the AI_MODEL_NAME env var)'
    })
  }

  // Resolve per-run options through the shared resolver:
  // request body → global AI settings → description profile defaults.
  // NOTE: the old `temperature || reqTemperature` fallback dropped an explicit 0.
  const limits = resolveRunLimits('descriptions', {
    quantity: max_sentences,
    temperature: reqTemperature,
    maxTokens: max_tokens,
    thinkingEnabled: thinking_enabled,
    aiSettings,
  })

  const clampedMaxTokens = limits.maxTokens
  const clampedTemperature = limits.temperature
  const thinkingEnabled = limits.thinkingEnabled

  // Custom-vs-default resolution lives in the shared util
  const systemPrompt = buildSystemPrompt('descriptions', limits, custom_prompt)

  // Nextcloud base URL for preview
  const ncBaseUrl = `http://${ncHost}:${ncPort}`

  console.log(`[generate-descriptions] Starting description generation for ${file_ids.length} file(s)`)
  console.log(`[generate-descriptions] AI Endpoint: ${aiEndpoint}`)
  console.log(`[generate-descriptions] Model: ${aiModel}`)
  console.log(`[generate-descriptions] Max Tokens: ${clampedMaxTokens}, Temperature: ${clampedTemperature}`)

  const results: Record<string, any> = {}

  // Process each file sequentially
  for (let i = 0; i < file_ids.length; i++) {
    const fileId = file_ids[i]

    try {
      console.log(`[generate-descriptions] Processing file ${i + 1}/${file_ids.length}: ${fileId}`)

      // Step 1: file name from oc_filecache (drizzle singleton, not a new Pool per file)
      let fileName = ''

      try {
        const rows = await db
          .select({ name: ocFilecache.name })
          .from(ocFilecache)
          .where(eq(ocFilecache.fileid, fileId))
          .limit(1)
        if (rows[0]?.name) {
          fileName = rows[0].name
          console.log(`[generate-descriptions] File info: name=${fileName}`)
        }
      } catch (dbError: any) {
        console.warn(`[generate-descriptions] Could not query database for file ${fileId}: ${dbError.message}`)
      }

      // Step 2: Load image preview from Nextcloud
      let imageBase64 = ''
      try {
        const previewUrl = `${ncBaseUrl}/core/preview?fileId=${fileId}&x=1080&y=1080`
        console.log(`[generate-descriptions] Fetching preview: ${previewUrl}`)

        const response = await fetch(previewUrl, {
          method: 'GET',
          headers: {
            'Authorization': `Basic ${Buffer.from(`${ncAcc}:${ncPass}`).toString('base64')}`
          }
        })

        console.log(`[generate-descriptions] Preview response status: ${response.status}, ok: ${response.ok}`)

        if (!response.ok) {
          const errorText = await response.text()
          throw new Error(`HTTP ${response.status}: ${errorText.substring(0, 300)}`)
        }

        const arrayBuffer = await response.arrayBuffer()
        const buffer = Buffer.from(arrayBuffer)
        imageBase64 = buffer.toString('base64')
        console.log(`[generate-descriptions] Preview loaded, size: ${buffer.length} bytes`)
      } catch (previewError: any) {
        console.error(`[generate-descriptions] Failed to load preview for file ${fileId}: ${previewError.message}`)

        results[fileId] = {
          file_id: fileId,
          file_name: fileName,
          description: '',
          raw_response: '',
          success: false,
          error: `Failed to load image preview: ${previewError.message}`
        }
        continue
      }

      // Step 3: Build the API request
      const messages = [
        {
          role: 'system' as const,
          content: systemPrompt
        },
        {
          role: 'user' as const,
          content: [
            {
              type: 'text' as const,
              text: buildUserInstruction('descriptions', limits)
            },
            {
              type: 'image_url' as const,
              image_url: {
                url: `data:image/jpeg;base64,${imageBase64}`
              }
            }
          ]
        }
      ]

      // Build payload
      const payload: any = {
        model: aiModel,
        messages: messages,
        max_tokens: clampedMaxTokens,
        temperature: clampedTemperature,
        stream: false
      }

      // Add thinking parameters if enabled (shared helper)
      applyThinkingFlag(payload, thinkingEnabled)

      // Build headers
      const headers: Record<string, string> = {
        'Content-Type': 'application/json'
      }
      if (aiApiKey) {
        headers['Authorization'] = `Bearer ${aiApiKey}`
      }

      // Step 4: Call the AI API
      console.log(`[generate-descriptions] Calling AI API...`)
      const aiResponse: any = await $fetch(aiEndpoint, {
        method: 'POST',
        headers,
        body: payload
      })

      console.log(`[generate-descriptions] Raw AI response keys: ${Object.keys(aiResponse || {})}`)

      // Step 5: Extract response text - handle multiple AI provider formats
      let textResponse = ''
      const choice = aiResponse?.choices?.[0]

      if (choice?.message?.content) {
        textResponse = choice.message.content
      } else if (choice?.message?.reasoning_content || choice?.message?.reasoning) {
        textResponse = choice.message.reasoning_content || choice.message.reasoning
        console.log(`[generate-descriptions] Detected thinking model response, using reasoning_content`)
      } else if (choice?.text) {
        textResponse = choice.text
      } else if (aiResponse?.response) {
        textResponse = aiResponse.response
      } else if (aiResponse?.generated_text) {
        textResponse = aiResponse.generated_text
      } else if (aiResponse?.result) {
        textResponse = aiResponse.result
      } else {
        console.error(`[generate-descriptions] Unexpected AI response structure:`, JSON.stringify(aiResponse).substring(0, 1000))
        throw new Error(`Unexpected API response format. Response keys: ${Object.keys(aiResponse || {}).join(', ')}`)
      }

      console.log(`[generate-descriptions] AI response: ${textResponse.substring(0, 200)}...`)

      results[fileId] = {
        file_id: fileId,
        file_name: fileName,
        description: textResponse,
        raw_response: textResponse,
        success: true
      }

    } catch (error: any) {
      console.error(`[generate-descriptions] Error processing file ${fileId}:`, error)
      results[fileId] = {
        file_id: fileId,
        file_name: '',
        description: '',
        raw_response: '',
        success: false,
        error: error.message || 'Unknown error occurred'
      }
    }
  }

  console.log(`[generate-descriptions] Description generation complete for ${file_ids.length} file(s)`)

  return {
    success: true,
    results
  }
})
