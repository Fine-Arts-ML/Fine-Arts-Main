/**
 * Fetch one generator job, including every per-file result collected so far.
 *
 * This is what the page calls on mount, and it is the whole answer to "does the
 * data survive a logout": the results are on the volume, keyed by job id, and
 * any authenticated operator can come back and read them.
 *
 * Supports a partial fetch (`?since=<currentIndex>`) so a page that is already
 * showing a run only pulls the results it is missing, rather than the whole
 * record on every poll.
 */

import { loadJob, isJobRunning, isDurable } from '~/server/utils/generatorJobs'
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

  // Ownership, enforced here rather than in the UI. A job id is a UUID, which
  // makes guessing impractical, but "impractical" is not a permission boundary
  // — the same lesson §8.3a of the findings document records.
  if (job.userId !== user.id) {
    throw createError({ statusCode: 404, statusMessage: 'Job not found' })
  }

  const sinceRaw = getQuery(event).since
  const since = sinceRaw === undefined || sinceRaw === '' ? -1 : Number(sinceRaw)

  // Only send results the client has not seen yet. `currentIndex` is the number
  // of files already processed, so anything at or above it is new.
  const results = Object.values(job.results).filter((result) => {
    const index = job.fileIds.indexOf(result.fileId)
    return index >= since
  })

  return {
    success: true,
    durable: isDurable(),
    /** Whether the worker is alive in this process right now. */
    running: isJobRunning(job.id),
    job: {
      id: job.id,
      status: job.status,
      pipelines: job.pipelines,
      fileIds: job.fileIds,
      /**
       * The selection with its metadata, so the page can rebuild its file rows
       * after a refresh or a re-login. Absent on job files written before this
       * field existed; the page then falls back to the bare ids.
       */
      files: job.files ?? null,
      options: job.options,
      stopRequested: job.stopRequested,
      currentIndex: job.currentIndex,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      startedAt: job.startedAt ?? null,
      finishedAt: job.finishedAt ?? null,
      error: job.error ?? null,
      username: job.username,
    },
    results,
  }
})