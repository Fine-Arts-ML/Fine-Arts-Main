/**
 * Generate Captions API
 * Calls the OpenAI-compatible LLM to generate SHORT captions / titles for images.
 *
 * Follows the same generate -> stage -> review -> sync pipeline as tags and
 * descriptions. This endpoint only GENERATES text; nothing is persisted here.
 * Pushing to production happens via staging/push -> staging/push-to-db, which
 * writes `bre_captions` (provenance 'ai') plus a FILE-LEVEL caption link.
 *
 * AI host/model configuration comes from the shared AI settings
 * (volume file -> env -> defaults), editable in App Settings -> AI Settings.
 *
 * Differences from generate-descriptions:
 *   - short single-line title instead of a descriptive paragraph
 *   - output is post-processed (trimmed, quotes stripped, length-guarded)
 *   - uses the drizzle singleton instead of a `new Pool()` per file
 *
 * Per-run options (max_chars, temperature, max_tokens, thinking_enabled,
 * custom_prompt) are resolved through the shared `generationPrompts` util.
 *
 * The title length limit used to be a hardcoded 120 here, while hand-written
 * captions were allowed up to 255 (caption-create.post.ts) — an inconsistency,
 * not a safeguard: `bre_captions.caption` is plain TEXT with no length
 * constraint. The limit is now the operator's slider value (default 60, max 255).
 */

import { $fetch } from 'ofetch'
import { eq } from 'drizzle-orm'
import { getAiSettings, buildChatCompletionsUrl } from '~/server/utils/aiSettings'
import {
  resolveRunLimits,
  buildSystemPrompt,
  buildUserInstruction,
  applyThinkingFlag,
  applyLengthGuard,
} from '~/server/utils/generationPrompts'
import { db } from '~/lib/db'
import { ocFilecache } from '~/lib/nextcloud-schema'

export default defineEventHandler(async (event: any) => {
  // --- Resolve AI configuration (App Settings -> AI Settings) ---
  const aiSettings = await getAiSettings()
  const aiEndpoint = buildChatCompletionsUrl(aiSettings)
  const aiModel = aiSettings.model
  const aiApiKey = aiSettings.apiKey

  // --- Nextcloud configuration (for preview fetch) ---
  const ncHost = process.env.NC_HOST || 'localhost'
  const ncPort = parseInt(process.env.NC_PORT || '8080')
  const ncAcc = process.env.NC_ACC || 'Tom'
  const ncPass = process.env.NC_PASS || ''
  const ncBaseUrl = `http://${ncHost}:${ncPort}`

  // --- Read + validate request ---
  const body = await readBody(event)
  const {
    file_ids,
    max_tokens,
    temperature: reqTemperature,
    max_chars,
    thinking_enabled,
    custom_prompt,
  }: {
    file_ids: Array<number | string>
    max_tokens?: number
    temperature?: number
    max_chars?: number
    thinking_enabled?: boolean
    custom_prompt?: string
  } = body || {}

  if (!file_ids || !Array.isArray(file_ids) || file_ids.length === 0) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid request: file_ids must be a non-empty array'
    })
  }

  if (!aiModel) {
    throw createError({
      statusCode: 500,
      statusMessage: 'AI model name is not configured. Please set it in App Settings -> AI Settings (or the AI_MODEL_NAME env var)'
    })
  }

  // Resolve per-run options through the shared resolver:
  // request body → global AI settings → caption profile defaults.
  const limits = resolveRunLimits('captions', {
    quantity: max_chars,
    temperature: reqTemperature,
    maxTokens: max_tokens,
    thinkingEnabled: thinking_enabled,
    aiSettings,
  })

  const clampedMaxTokens = limits.maxTokens
  const clampedTemperature = limits.temperature
  const thinkingEnabled = limits.thinkingEnabled
  const titleMaxLength = limits.quantity

  // Custom-vs-default resolution lives in the shared util
  const systemPrompt = buildSystemPrompt('captions', limits, custom_prompt)

  console.log(`[generate-captions] Starting generation for ${file_ids.length} file(s)`)
  console.log(`[generate-captions] AI Endpoint: ${aiEndpoint}`)
  console.log(`[generate-captions] Model: ${aiModel}`)
  console.log(`[generate-captions] Max Tokens: ${clampedMaxTokens}, Temperature: ${clampedTemperature}`)

  const results: Record<string, any> = {}

  // --- Process each file sequentially (same shape as generate-descriptions) ---
  for (let i = 0; i < file_ids.length; i++) {
    const rawFileId = file_ids[i]
    const fileId = Number(rawFileId)
    const fileIdStr = String(rawFileId)

    let fileName = ''

    try {
      console.log(`[generate-captions] Processing file ${i + 1}/${file_ids.length}: ${fileIdStr}`)

      // Step 1: file name from oc_filecache (drizzle singleton, not a new Pool)
      try {
        const rows = await db
          .select({ name: ocFilecache.name })
          .from(ocFilecache)
          .where(eq(ocFilecache.fileid, fileId))
          .limit(1)
        if (rows[0]?.name) {
          fileName = rows[0].name
          console.log(`[generate-captions] File info: name=${fileName}`)
        }
      } catch (dbError: any) {
        console.warn(`[generate-captions] Could not query database for file ${fileIdStr}: ${dbError.message}`)
      }

      // Step 2: load preview from Nextcloud
      let imageBase64 = ''
      try {
        const previewUrl = `${ncBaseUrl}/core/preview?fileId=${fileId}&x=1080&y=1080`
        console.log(`[generate-captions] Fetching preview: ${previewUrl}`)

        const response = await fetch(previewUrl, {
          method: 'GET',
          headers: {
            'Authorization': `Basic ${Buffer.from(`${ncAcc}:${ncPass}`).toString('base64')}`
          }
        })

        console.log(`[generate-captions] Preview response status: ${response.status}, ok: ${response.ok}`)

        if (!response.ok) {
          const errorText = await response.text()
          throw new Error(`HTTP ${response.status}: ${errorText.substring(0, 300)}`)
        }

        const arrayBuffer = await response.arrayBuffer()
        const buffer = Buffer.from(arrayBuffer)
        imageBase64 = buffer.toString('base64')
        console.log(`[generate-captions] Preview loaded, size: ${buffer.length} bytes`)
      } catch (previewError: any) {
        console.error(`[generate-captions] Failed to load preview for file ${fileIdStr}: ${previewError.message}`)
        results[fileIdStr] = {
          file_id: fileIdStr,
          file_name: fileName,
          caption: '',
          raw_response: '',
          success: false,
          error: `Failed to load image preview: ${previewError.message}`
        }
        continue
      }

      // Step 3: build the chat-completions payload
      const messages = [
        { role: 'system' as const, content: systemPrompt },
        {
          role: 'user' as const,
          content: [
            { type: 'text' as const, text: buildUserInstruction('captions', limits) },
            { type: 'image_url' as const, image_url: { url: `data:image/jpeg;base64,${imageBase64}` } }
          ]
        }
      ]

      const payload: any = {
        model: aiModel,
        messages,
        max_tokens: clampedMaxTokens,
        temperature: clampedTemperature,
        stream: false
      }

      // Add thinking parameters if enabled (shared helper)
      applyThinkingFlag(payload, thinkingEnabled)

      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (aiApiKey) headers['Authorization'] = `Bearer ${aiApiKey}`

      // Step 4: call the AI API
      console.log(`[generate-captions] Calling AI API...`)
      const aiResponse: any = await $fetch(aiEndpoint, {
        method: 'POST',
        headers,
        body: payload
      })

      console.log(`[generate-captions] Raw AI response keys: ${Object.keys(aiResponse || {})}`)

      // Step 5: extract text - handle multiple provider shapes (incl. thinking models)
      let textResponse = ''
      const choice = aiResponse?.choices?.[0]

      if (choice?.message?.content) {
        textResponse = choice.message.content
      } else if (choice?.message?.reasoning_content || choice?.message?.reasoning) {
        textResponse = choice.message.reasoning_content || choice.message.reasoning
        console.log(`[generate-captions] Detected thinking model response, using reasoning_content`)
      } else if (choice?.text) {
        textResponse = choice.text
      } else if (aiResponse?.response) {
        textResponse = aiResponse.response
      } else if (aiResponse?.generated_text) {
        textResponse = aiResponse.generated_text
      } else if (aiResponse?.result) {
        textResponse = aiResponse.result
      } else {
        console.error(`[generate-captions] Unexpected AI response structure:`, JSON.stringify(aiResponse).substring(0, 1000))
        throw new Error(`Unexpected API response format. Response keys: ${Object.keys(aiResponse || {}).join(', ')}`)
      }

      // Step 6: normalise into a clean single-line title (operator's length limit)
      const caption = applyLengthGuard(String(textResponse), titleMaxLength)

      console.log(`[generate-captions] Normalised caption: "${caption}"`)

      if (!caption) {
        throw new Error('AI returned an empty caption after normalisation')
      }

      results[fileIdStr] = {
        file_id: fileIdStr,
        file_name: fileName,
        caption,
        raw_response: String(textResponse),
        success: true
      }

    } catch (error: any) {
      console.error(`[generate-captions] Error processing file ${fileIdStr}:`, error)
      results[fileIdStr] = {
        file_id: fileIdStr,
        file_name: fileName,
        caption: '',
        raw_response: '',
        success: false,
        error: error.message || 'Unknown error occurred'
      }
    }
  }

  console.log(`[generate-captions] Generation complete for ${file_ids.length} file(s)`)

  return { success: true, results }
})