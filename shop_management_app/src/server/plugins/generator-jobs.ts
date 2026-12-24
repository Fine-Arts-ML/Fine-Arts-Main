/**
 * Nitro startup plugin: reconcile generator jobs after a restart.
 *
 * WHY THIS EXISTS
 * ---------------
 * A generator job's LOOP lives in this process (see `generatorJobs.ts`), while
 * its RESULTS live on the mounted volume. Those two lifetimes do not match:
 * when the container restarts, every file already finished is still on disk,
 * but the loop that was walking the file list is gone.
 *
 * Nothing in the code can tell a running job from a dead one by looking at the
 * file — both say `"status": "running"`. So the honest thing to do at boot is
 * to say so: any job left `running` or `queued` is marked `interrupted`, and
 * the operator sees exactly how far it got instead of a spinner that will never
 * finish.
 *
 * Resuming automatically was rejected deliberately. It would mean guessing how
 * far the previous process got, and re-sending files to the LLM that had
 * already been paid for. `currentIndex` is persisted precisely so a RESUME
 * endpoint can do this explicitly, with the operator choosing which files are
 * left, rather than the server deciding on its own.
 *
 * Nitro plugin naming: files in `server/plugins/` are auto-registered. The
 * `.ts` extension and the `defineNitroPlugin` export are what make it run.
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