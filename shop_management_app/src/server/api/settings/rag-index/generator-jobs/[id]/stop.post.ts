/**
 * Stop a running generator job.
 *
 * WHY THIS IS A SEPARATE ENDPOINT AND NOT AN ABORT CONTROLLER
 * -----------------------------------------------------------
 * The old Stop button created an `AbortController` and called `.abort()` on it,
 * but **never passed the signal to `$fetch`** — so the request kept running and
 * only a JS flag between iterations had any effect. The same defect was found
 * in `useLinkedFiles`. A stop has to be a signal the SERVER can see, because
 * the loop now lives there.
 *
 * The stop is cooperative: the file currently in flight is allowed to finish,
 * and its result is kept. Aborting mid-LLM-call would waste the tokens already
 * spent and leave a half-written result on disk.
 */

import { loadJob, requestJobStop, isJobRunning, persistJob } from '~/server/utils/generatorJobs'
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

  if (!isJobRunning(job.id)) {
    // Already finished. Reported as a no-op rather than an error, so the UI can
    // simply refresh instead of showing a failure for a run that ended on its own.
    return {
      success: true,
      stopped: false,
      status: job.status,
      message: 'This job is not running.',
    }
  }

  requestJobStop(job.id)

  // Record the request immediately, not only when the worker notices. If the
  // process dies between the request and the next file, the job file must not
  // still claim the run is simply in progress.
  job.stopRequested = true
  await persistJob(job)

  const processed = Object.keys(job.results).length
  console.log(`[generator-jobs] Stop requested for job ${job.id} at ${processed}/${job.fileIds.length}`)

  return {
    success: true,
    stopped: true,
    status: job.status,
    processed,
    total: job.fileIds.length,
  }
})