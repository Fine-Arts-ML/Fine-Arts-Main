/**
 * Per-file generation for the server-side generator jobs.
 *
 * WHY THIS EXISTS
 * ---------------
 * The three generation endpoints each carried their own copy of the same six
 * steps — resolve AI settings, read the filename from `oc_filecache`, fetch the
 * Nextcloud preview, build the chat-completions payload, extract the text out
 * of whichever provider shape came back, and normalise it. That is the
 * "logic duplicated across near-identical copies where one copy diverges"
 * pattern the findings document keeps recording: `generate-tags-direct` had a
 * `requireOperator()` guard the other two lacked, and only captions got the
 * length guard.
 *
 * This module is that logic ONCE. Each pipeline differs only in:
 *   - which `PipelineKind` it resolves its limits against, and
 *   - how the returned text is normalised (split on `;` / prose / title guard).
 *
 * Nothing here writes to the database. Moving results into Nextcloud remains a
 * separate, operator-initiated act (`staging/push` → `staging/push-to-db`).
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
  type PipelineKind,
  type RunLimits,
} from '~/server/utils/generationPrompts'
import { db } from '~/lib/db'
import { ocFilecache } from '~/lib/nextcloud-schema'
import type { GeneratorJob, JobFileResult, JobPipeline } from './generatorJobs'

/** Resolved configuration for one job, shared across every file in that job. */
interface RunContext {
  aiEndpoint: string
  aiModel: string
  aiApiKey: string
  ncBaseUrl: string
  ncAuth: string
  limits: Record<PipelineKind, RunLimits>
  systemPrompts: Record<PipelineKind, string>
}

/**
 * Build the context once per job rather than once per file.
 *
 * The settings file is small, but a 1,500-file run should not read it 1,500
 * times — and resolving the prompt once guarantees every file in a run used
 * identical instructions.
 */
async function buildContext(job: GeneratorJob): Promise<RunContext> {
  const aiSettings = await getAiSettings()

  const kinds: PipelineKind[] = ['tags', 'descriptions', 'captions']
  const limits = {} as Record<PipelineKind, RunLimits>
  const systemPrompts = {} as Record<PipelineKind, string>

  for (const kind of kinds) {
    // Each pipeline reads ITS OWN quantity knob. Passing `max_tags` to the
    // captions pipeline would clamp a title length with a tag count.
    const quantity =
      kind === 'tags'
        ? job.options.maxTags
        : kind === 'descriptions'
          ? job.options.maxSentences
          : job.options.maxChars

    limits[kind] = resolveRunLimits(kind, {
      quantity,
      temperature: job.options.temperature,
      maxTokens: job.options.maxTokens,
      thinkingEnabled: job.options.thinkingEnabled,
      aiSettings,
    })
    systemPrompts[kind] = buildSystemPrompt(kind, limits[kind], job.options.customPrompt)
  }

  return {
    aiEndpoint: buildChatCompletionsUrl(aiSettings),
    aiModel: aiSettings.model,
    aiApiKey: aiSettings.apiKey,
    ncBaseUrl: `http://${process.env.NC_HOST || 'localhost'}:${parseInt(process.env.NC_PORT || '8080')}`,
    ncAuth: `Basic ${Buffer.from(`${process.env.NC_ACC || 'Tom'}:${process.env.NC_PASS || ''}`).toString('base64')}`,
    limits,
    systemPrompts,
  }
}

/** The pipelines a job actually runs, expanded from its mode. */
export function jobKinds(pipelines: JobPipeline): PipelineKind[] {
  switch (pipelines) {
    case 'tags':
      return ['tags']
    case 'descriptions':
      return ['descriptions']
    case 'captions':
      return ['captions']
    case 'both':
      return ['tags', 'descriptions']
    case 'all':
      return ['tags', 'descriptions', 'captions']
  }
}

/**
 * Read the filename for one file. Best-effort: a missing row must not fail the
 * generation, which is the behaviour the endpoints already had.
 */
async function resolveFileName(fileId: number): Promise<string> {
  try {
    const rows = await db
      .select({ name: ocFilecache.name })
      .from(ocFilecache)
      .where(eq(ocFilecache.fileid, fileId))
      .limit(1)
    return rows[0]?.name || ''
  } catch (error: any) {
    console.warn(`[generatorRun] Could not query database for file ${fileId}: ${error?.message}`)
    return ''
  }
}

/** Fetch and base64-encode a Nextcloud preview. Throws when it cannot be loaded. */
async function loadPreviewBase64(ctx: RunContext, fileId: number): Promise<string> {
  const previewUrl = `${ctx.ncBaseUrl}/core/preview?fileId=${fileId}&x=1080&y=1080`

  const response = await fetch(previewUrl, {
    method: 'GET',
    headers: { Authorization: ctx.ncAuth },
  })

  if (!response.ok) {
    const errorText = await response.text().catch(() => '')
    throw new Error(`Failed to load image preview: HTTP ${response.status}: ${errorText.substring(0, 300)}`)
  }

  const buffer = Buffer.from(await response.arrayBuffer())
  return buffer.toString('base64')
}

/**
 * Extract the assistant's text from whichever provider shape came back.
 *
 * Kept verbatim from the endpoints, including the thinking-model branch: some
 * servers return an empty `content` and put the answer in `reasoning_content`.
 */
function extractText(aiResponse: any): string {
  const choice = aiResponse?.choices?.[0]

  if (choice?.message?.content) return choice.message.content
  if (choice?.message?.reasoning_content || choice?.message?.reasoning) {
    return choice.message.reasoning_content || choice.message.reasoning
  }
  if (choice?.text) return choice.text
  if (aiResponse?.response) return aiResponse.response
  if (aiResponse?.generated_text) return aiResponse.generated_text
  if (aiResponse?.result) return aiResponse.result

  throw new Error(
    `Unexpected API response format. Response keys: ${Object.keys(aiResponse || {}).join(', ')}`
  )
}

/** One provider call for one pipeline. */
async function callLlm(
  ctx: RunContext,
  kind: PipelineKind,
  imageBase64: string
): Promise<string> {
  const limits = ctx.limits[kind]

  const payload: any = {
    model: ctx.aiModel,
    messages: [
      { role: 'system', content: ctx.systemPrompts[kind] },
      {
        role: 'user',
        content: [
          { type: 'text', text: buildUserInstruction(kind, limits) },
          { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${imageBase64}` } },
        ],
      },
    ],
    max_tokens: limits.maxTokens,
    temperature: limits.temperature,
    stream: false,
  }

  applyThinkingFlag(payload, limits.thinkingEnabled)

  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (ctx.aiApiKey) headers['Authorization'] = `Bearer ${ctx.aiApiKey}`

  const aiResponse: any = await $fetch(ctx.aiEndpoint, {
    method: 'POST',
    headers,
    body: payload,
  })

  return extractText(aiResponse)
}

/** Normalise raw model output into the shape this pipeline stores. */
function normalise(kind: PipelineKind, text: string, limits: RunLimits): string[] | string {
  switch (kind) {
    case 'tags':
      // The output contract is a semicolon-separated list; the endpoint's parser
      // has always split on `;`.
      return text
        .split(';')
        .map((tag: string) => tag.trim())
        .filter((tag: string) => tag.length > 0)
        .slice(0, limits.quantity)
    case 'captions':
      return applyLengthGuard(text, limits.quantity)
    case 'descriptions':
      return text.trim()
  }
}

/**
 * Generate one file for one job, across every pipeline the job selected.
 *
 * A failure in one pipeline does not discard the others: if captions fail
 * after tags succeeded, the tags are kept and the failure is recorded. Throwing
 * here would lose paid output that already exists.
 */
export async function generateForJobFile(job: GeneratorJob, fileIdStr: string): Promise<JobFileResult> {
  const result: JobFileResult = { fileId: fileIdStr, fileName: '', success: true }
  const failures: string[] = []

  // Carry the selection's metadata onto the result, so the job is self-describing
  // and the page can rebuild its rows after a refresh without re-scanning.
  const meta = job.files?.find((f) => f.fileId === fileIdStr)
  if (meta) {
    result.filePath = meta.filePath
    result.fileSize = meta.fileSize
    result.mimeType = meta.mimeType
    result.lastModified = meta.lastModified ?? null
  }

  // The context is injected through a WeakMap rather than a field on the job,
  // because the job object is serialised to JSON after every file — AI
  // endpoints, credentials and prompts do not belong in a file on disk.
  const ctx = contexts.get(job)
  if (!ctx) throw new Error('Job run context is not initialised')

  const fileId = Number(fileIdStr)
  if (!Number.isFinite(fileId)) {
    return { ...result, success: false, error: `Invalid file id: ${fileIdStr}` }
  }

  result.fileName = await resolveFileName(fileId)

  let imageBase64 = ''
  try {
    imageBase64 = await loadPreviewBase64(ctx, fileId)
  } catch (error: any) {
    // No preview means no generation for ANY pipeline — every one needs the image.
    return { ...result, success: false, error: error?.message || 'Failed to load preview' }
  }

  for (const kind of jobKinds(job.pipelines)) {
    try {
      const text = await callLlm(ctx, kind, imageBase64)
      const value = normalise(kind, text, ctx.limits[kind])

      if (kind === 'tags') {
        const tags = value as string[]
        if (tags.length === 0) throw new Error('Model returned no usable tags')
        result.tags = tags
      } else if (kind === 'descriptions') {
        const description = value as string
        if (!description) throw new Error('Model returned an empty description')
        result.description = description
      } else {
        const caption = value as string
        if (!caption) throw new Error('AI returned an empty caption after normalisation')
        result.caption = caption
      }
    } catch (error: any) {
      const message = error?.message || 'Unknown error'
      console.error(`[generatorRun] ${kind} failed for file ${fileIdStr}:`, message)
      failures.push(`${kind}: ${message}`)
    }
  }

  if (failures.length > 0) {
    result.error = failures.join(' | ')
    // A run where at least one pipeline produced something is still a partial
    // success — the operator can use what came back. Only when NOTHING came
    // back is the file a failure.
    const produced = Boolean(result.tags?.length || result.description || result.caption)
    result.success = produced
  }

  return result
}

/**
 * Per-job run contexts.
 *
 * Declared before first use on purpose: `generateForJobFile` reads it, and a
 * `const` in the module's tail would be in the temporal dead zone for any call
 * that happened during module evaluation.
 */
const contexts = new WeakMap<GeneratorJob, RunContext>()

/** Attach the resolved context. Called by the job runner before the first file. */
export async function prepareJob(job: GeneratorJob): Promise<void> {
  contexts.set(job, await buildContext(job))
}