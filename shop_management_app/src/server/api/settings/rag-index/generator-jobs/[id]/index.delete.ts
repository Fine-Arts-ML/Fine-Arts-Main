/**
 * Delete one generator job and its results.
 *
 * WHY THIS EXISTS
 * ---------------
 * "Clear All" on the generator page used to wipe the browser-side Maps, and that
 * was sufficient while the results lived nowhere else. Once they moved to a job
 * file on the volume, clearing the page left the FILE behind — so a refresh
 * restored everything the operator had just cleared.
 *
 * The delete is scoped to the OWNER. A job id is a UUID, which makes guessing
 * impractical, but "impractical" is not a permission boundary — the same lesson
 * §8.3a of the findings document records. A wrong id therefore returns 404 rather
 * than 403, so the endpoint cannot be used to confirm that a job exists.
 *
 * A RUNNING job is refused with 409. Deleting the record under a live worker
 * would orphan it: the loop keeps writing to a path that no longer exists, and
 * the operator loses the run with no explanation. Stop it first.
 */

import { deleteJob, loadJob } from '~/server/utils/generatorJobs'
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

  const result = await deleteJob(job.id)

  if (result === 'running') {
    throw createError({
      statusCode: 409,
      statusMessage: 'This job is still running. Stop it before deleting it.',
    })
  }

  console.log(`[generator-jobs] Deleted job ${job.id} (${job.results ? Object.keys(job.results).length : 0} results)`)

  return { success: true, deleted: true }
})