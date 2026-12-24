/**
 * Nitro startup plugin: reconcile generator jobs after a restart.
 *
 * A job's LOOP lives in the process while its RESULTS live on the volume, and
 * those lifetimes do not match. Anything left `running`/`queued` at boot is
 * marked `interrupted` — never silently resumed, which would mean guessing how
 * far the previous process got and re-paying for LLM calls.
 *
 * Full narrative: §10.4 of plans/APP-DOCUMENTATION-AND-FINDINGS.md.
 */

import { reconcileInterruptedJobs, isDurable, getJobsDir } from '../utils/generatorJobs'

// `defineNitroPlugin` is a Nitro auto-import, exactly as `defineEventHandler`
// is in every route handler in this repo. It is typed once `.nuxt/` has been
// generated (`npm run postinstall`), which is why route handlers can use it
// without an import statement.

export default defineNitroPlugin(async () => {
  if (!isDurable()) {
    // Not fatal — jobs still run — but the operator deserves to know that a
    // restart will lose the run rather than being told nothing.
    console.warn(
      `[generatorJobs] Job directory ${getJobsDir()} is NOT on a persistent volume. ` +
        'Generator runs will not survive a container restart. Mount a volume at /app/data ' +
        '(or set GENERATOR_JOBS_DIR).'
    )
  }

  try {
    const reconciled = await reconcileInterruptedJobs()
    if (reconciled > 0) {
      console.warn(
        `[generatorJobs] ${reconciled} job(s) were interrupted by the previous shutdown ` +
          'and have been marked as such.'
      )
    }
  } catch (error: any) {
    // A failure here must not stop the app from booting. Worst case the UI
    // shows a stale "running" job, which the Stop button can still clear.
    console.error('[generatorJobs] Could not reconcile interrupted jobs:', error?.message)
  }
})