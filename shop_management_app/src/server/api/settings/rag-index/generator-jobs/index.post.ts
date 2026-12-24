/**
 * Start a generator job.
 *
 * THE POINT OF THIS ENDPOINT
 * --------------------------
 * It returns immediately. The run continues in the server process after the
 * response is sent, so closing the tab, navigating away or logging out no
 * longer destroys the work. Every completed file is written to the job file on
 * the volume as it finishes, not at the end.
 *
 * It deliberately does NOT write to Nextcloud. Results stay in the job until
 * the operator explicitly pushes them (staging/push → staging/push-to-db),
 * which is the existing review gate and stays the only path to production.
 *
 * WHY THE THREE OLD ENDPOINTS ARE NOT DELETED
 * --------------------------------------------
 * `generate-tags-direct`, `generate-descriptions` and `generate-captions` are
 * still used for SINGLE-file generation from the expanded card view, where
 * waiting for the answer in the same request is the right behaviour. They are
 * now also the fallback if the job runner is unavailable. What changed is that
 * a multi-file run no longer goes through them one request at a time.
 */

import { createAndStartJob, type JobPipeline } from '~/server/utils/generatorJobs'
import { requireOperator } from '~/server/utils/requireRole'
import type { Viewer } from '~/server/utils/guestScope'

const VALID_PIPELINES: JobPipeline[] = ['tags', 'descriptions', 'captions', 'both', 'all']

export default defineEventHandler(async (event: any) => {
  requireOperator(event.context?.user as Viewer | null | undefined)

  const user = event.context.user as Viewer
  const body = await readBody(event)

  const {
    file_ids,
    files,
    pipelines,
    max_tags,
    max_sentences,
    max_chars,
    temperature,
    max_tokens,
    thinking_enabled,
    custom_prompt,
  }: {
    file_ids?: unknown
    /** Selection metadata, so the job can rebuild its file list after a refresh. */
    files?: Array<{
      file_id?: unknown
      file_name?: unknown
      file_path?: unknown
      file_size?: unknown
      mime_type?: unknown
      last_modified?: unknown
    }>
    pipelines?: unknown
    max_tags?: number
    max_sentences?: number
    max_chars?: number
    temperature?: number
    max_tokens?: number
    thinking_enabled?: boolean
    custom_prompt?: string
  } = body || {}

  if (!Array.isArray(file_ids) || file_ids.length === 0) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid request: file_ids must be a non-empty array',
    })
  }

  // Deduplicated, because the selection can contain the same file twice once a
  // folder is re-scanned — and generating twice for one file is pure cost.
  const fileIds = Array.from(new Set(file_ids.map((id: unknown) => String(id))))

  const pipeline = (pipelines as JobPipeline) || 'all'
  if (!VALID_PIPELINES.includes(pipeline)) {
    throw createError({
      statusCode: 400,
      statusMessage: `pipelines must be one of: ${VALID_PIPELINES.join(', ')}`,
    })
  }

  // A run of this size would take longer than any sane request timeout, and the
  // operator almost certainly meant to narrow the selection. Refuse rather than
  // start something that cannot be reviewed.
  const MAX_FILES = Number(process.env.GENERATOR_JOB_MAX_FILES) || 500
  if (fileIds.length > MAX_FILES) {
    throw createError({
      statusCode: 400,
      statusMessage: `Refusing to start a job for ${fileIds.length} files. The maximum per run is ${MAX_FILES}.`,
    })
  }

  // Metadata is stored ALONGSIDE the ids, never instead of them: `file_ids`
  // remains the authoritative list of what to generate, so a client that sends
  // only ids still works. The metadata is what lets the page rebuild its rows
  // after a refresh or a re-login without re-scanning.
  const fileMetas = Array.isArray(files)
    ? files
        .map((f) => ({
          fileId: String(f?.file_id ?? ''),
          fileName: typeof f?.file_name === 'string' ? f.file_name : '',
          filePath: typeof f?.file_path === 'string' ? f.file_path : undefined,
          fileSize: typeof f?.file_size === 'number' ? f.file_size : undefined,
          mimeType: typeof f?.mime_type === 'string' ? f.mime_type : undefined,
          lastModified: typeof f?.last_modified === 'string' ? f.last_modified : null,
        }))
        .filter((f) => f.fileId !== '')
    : undefined

  const job = createAndStartJob({
    userId: user.id,
    // `Viewer` carries only id/role, so the username is resolved from the
    // session rather than assumed to be on the context object. It is a display
    // label for the job list — never an authorisation input.
    username: (user as any).nextcloudUid || String(user.id),
    pipelines: pipeline,
    fileIds,
    files: fileMetas,
    options: {
      maxTags: max_tags,
      maxSentences: max_sentences,
      maxChars: max_chars,
      temperature,
      maxTokens: max_tokens,
      thinkingEnabled: thinking_enabled,
      customPrompt: custom_prompt,
    },
  })

  console.log(
    `[generator-jobs] Started job ${job.id} for user ${user.id}: ` +
      `${fileIds.length} file(s), pipelines=${pipeline}`
  )

  return {
    success: true,
    jobId: job.id,
    total: fileIds.length,
    pipelines,
    status: job.status,
  }
})