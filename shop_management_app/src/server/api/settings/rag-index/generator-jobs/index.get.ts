/**
 * List the operator's generator jobs.
 *
 * Returns a SUMMARY per job, never the full result set: a 1,500-file run
 * carrying three pipelines of text would be a multi-megabyte list response, and
 * the list view only needs counts and status. Individual results come from
 * `/api/settings/rag-index/generator-jobs/[id]`.
 *
 * Scoped to the caller: jobs are created per user and are never shared, so a
 * job belonging to another operator is not merely hidden here, it does not
 * exist for them.
 */

import { listJobs, isDurable, getJobsDir } from '~/server/utils/generatorJobs'
import { requireOperator } from '~/server/utils/requireRole'
import type { Viewer } from '~/server/utils/guestScope'

export default defineEventHandler(async (event: any) => {
  // Operators only. A guest must not be able to enumerate other users' jobs,
  // and must not be able to start runs that spend the operator's LLM quota.
  requireOperator(event.context?.user as Viewer | null | undefined)

  const user = event.context.user as Viewer
  const limit = Math.min(Number(getQuery(event).limit) || 20, 100)

  const jobs = await listJobs(user.id, limit)

  return {
    success: true,
    /**
     * Whether job files are landing on a persistent volume. Surfaced so the UI
     * can tell the operator when a restart will lose a run, instead of letting
     * them discover it.
     */
    durable: isDurable(),
    jobsDir: getJobsDir(),
    jobs: jobs.map((job) => {
      const results = Object.values(job.results)
      return {
        id: job.id,
        status: job.status,
        pipelines: job.pipelines,
        total: job.fileIds.length,
        processed: results.length,
        succeeded: results.filter((r) => r.success).length,
        failed: results.filter((r) => !r.success).length,
        currentIndex: job.currentIndex,
        stopRequested: job.stopRequested,
        createdAt: job.createdAt,
        updatedAt: job.updatedAt,
        startedAt: job.startedAt ?? null,
        finishedAt: job.finishedAt ?? null,
        error: job.error ?? null,
        username: job.username,
      }
    }),
  }
})