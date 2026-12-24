/**
 * Push a finished job's results into the EXISTING staging tables.
 *
 * WHY THIS STEP EXISTS AT ALL
 * ---------------------------
 * The operator asked for the run to survive a logout without anything being
 * written to Nextcloud automatically. So there is a deliberate gap between
 * "generated" and "in the database", and this endpoint is the bridge across it.
 *
 * It writes to `bre_tags_staging` / `bre_tag_map_staging` /
 * `bre_descriptions_staging` / `bre_captions_staging` — the SAME tables the
 * generator page already stages into, via the same `session_id = userId`
 * scoping. Nothing here touches `oc_systemtag`, `bre_descriptions` or
 * `bre_captions`. Promoting staged rows to production remains
 * `staging/push-to-db`, reached from the Review page.
 *
 * In other words the pipeline is unchanged:
 *
 *   generate  →  [THIS]  →  review  →  push-to-db
 *
 * The only difference is that "generate" no longer depends on a browser being
 * open, so the operator can stage (and review) at their leisure.
 *
 * NO NEW TABLE. The staging tables already exist (migrations 004 and 012), so
 * this is a new writer against existing schema, not a schema change.
 */

import { eq, and } from 'drizzle-orm'
import {
  breTagsStaging,
  breTagMapStaging,
  breDescriptionsStaging,
  breCaptionsStaging,
} from '~/lib/nextcloud-schema'
import { getDb } from '~/lib/db'
import { loadJob, persistJob, type JobFileResult } from '~/server/utils/generatorJobs'
import { requireOperator } from '~/server/utils/requireRole'
import type { Viewer } from '~/server/utils/guestScope'

export default defineEventHandler(async (event: any) => {
  requireOperator(event.context?.user as Viewer | null | undefined)

  const user = event.context.user as Viewer
  const jobId = getRouterParam(event, 'id')

  if (!jobId) {
    throw createError({ statusCode: 400, statusMessage: 'Missing job id' })
  }

  const job = await loadJob(jobId)
  if (!job) {
    throw createError({ statusCode: 404, statusMessage: 'Job not found' })
  }
  if (job.userId !== user.id) {
    throw createError({ statusCode: 404, statusMessage: 'Job not found' })
  }

  if (job.status === 'running' || job.status === 'queued') {
    throw createError({
      statusCode: 409,
      statusMessage: 'This job is still running. Stop it or wait for it to finish before staging.',
    })
  }

  const body = await readBody(event).catch(() => ({}))
  const { file_ids }: { file_ids?: unknown } = (body as any) || {}

  // Which files to stage. Default: everything that succeeded and has not been
  // staged yet, so pressing the button twice does not duplicate work.
  const requested = Array.isArray(file_ids) ? file_ids.map((id: unknown) => String(id)) : null

  const candidates = Object.values(job.results).filter((result) => {
    if (!result.success) return false
    if (result.pushed) return false
    if (requested && !requested.includes(result.fileId)) return false
    return true
  })

  if (candidates.length === 0) {
    return {
      success: true,
      staged: 0,
      message: 'Nothing to stage — every result is either unsuccessful or already staged.',
    }
  }

  const db = getDb()
  const sessionId = String(user.id)

  const results = {
    tagsStaged: 0,
    descriptionsStaged: 0,
    captionsStaged: 0,
    filesStaged: 0,
    errors: [] as string[],
  }

  for (const result of candidates) {
    try {
      await stageOneFile(db, sessionId, result, job.pipelines, results)
      // Marked on the job so a second press is a no-op and the UI can show
      // "staged" per file. Persisted immediately: a crash part-way through must
      // not cause the same file to be staged twice.
      result.pushed = true
      await persistJob(job)
      results.filesStaged++
    } catch (error: any) {
      results.errors.push(`${result.fileId}: ${error?.message || 'Unknown error'}`)
      console.error(`[generator-jobs] Failed to stage file ${result.fileId}:`, error)
    }
  }

  job.updatedAt = new Date().toISOString()
  await persistJob(job)

  console.log(
    `[generator-jobs] Job ${job.id}: staged ${results.filesStaged} file(s) ` +
      `(${results.tagsStaged} tags, ${results.descriptionsStaged} descriptions, ${results.captionsStaged} captions)`
  )

  return { success: true, ...results }
})

/**
 * Stage one file's three pipelines.
 *
 * Mirrors `staging/push.post.ts` exactly — including its delete-then-insert
 * semantics for descriptions and captions, which is correct here because a job
 * produces at most one of each per file.
 */
async function stageOneFile(
  db: ReturnType<typeof getDb>,
  sessionId: string,
  result: JobFileResult,
  pipelines: string,
  results: { tagsStaged: number; descriptionsStaged: number; captionsStaged: number; errors: string[] }
): Promise<void> {
  const wantsTags = pipelines === 'tags' || pipelines === 'both' || pipelines === 'all'
  const wantsDescriptions =
    pipelines === 'descriptions' || pipelines === 'both' || pipelines === 'all'
  const wantsCaptions = pipelines === 'captions' || pipelines === 'all'

  if (wantsTags && result.tags?.length) {
    for (const tagName of result.tags) {
      const existing = await db
        .select()
        .from(breTagsStaging)
        .where(and(eq(breTagsStaging.sessionId, sessionId), eq(breTagsStaging.name, tagName)))
        .limit(1)

      let tagId: number
      const existingTag = existing[0]
      if (existingTag) {
        tagId = existingTag.id
      } else {
        const inserted = await db
          .insert(breTagsStaging)
          .values({ sessionId, name: tagName })
          .returning({ id: breTagsStaging.id })
        const row = inserted[0]
        if (!row) throw new Error(`Could not stage tag "${tagName}"`)
        tagId = row.id
      }

      const existingMapping = await db
        .select()
        .from(breTagMapStaging)
        .where(
          and(
            eq(breTagMapStaging.sessionId, sessionId),
            eq(breTagMapStaging.tagId, tagId),
            eq(breTagMapStaging.fileId, result.fileId)
          )
        )
        .limit(1)

      if (existingMapping.length === 0) {
        await db.insert(breTagMapStaging).values({
          sessionId,
          tagId,
          fileId: result.fileId,
        })
      }

      results.tagsStaged++
    }
  }

  if (wantsDescriptions && result.description) {
    await db
      .delete(breDescriptionsStaging)
      .where(
        and(
          eq(breDescriptionsStaging.sessionId, sessionId),
          eq(breDescriptionsStaging.fileId, result.fileId)
        )
      )

    await db.insert(breDescriptionsStaging).values({
      sessionId,
      fileId: result.fileId,
      description: result.description,
    })
    results.descriptionsStaged++
  }

  if (wantsCaptions && result.caption) {
    await db
      .delete(breCaptionsStaging)
      .where(
        and(
          eq(breCaptionsStaging.sessionId, sessionId),
          eq(breCaptionsStaging.fileId, result.fileId)
        )
      )

    await db.insert(breCaptionsStaging).values({
      sessionId,
      fileId: result.fileId,
      caption: result.caption,
    })
    results.captionsStaged++
  }
}