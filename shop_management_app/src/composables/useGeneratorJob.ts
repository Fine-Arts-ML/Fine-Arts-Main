/**
 * Client-side view of a SERVER-SIDE generator job.
 *
 * WHY THIS EXISTS
 * ---------------
 * `tags.vue` used to own the generation loop: it awaited one HTTP request per
 * file and stored the answers in `useState()` Maps. Closing the tab, logging
 * out or navigating away therefore destroyed the run and every result it had
 * produced — none of it reached the database until the operator pressed "Stage".
 *
 * The loop now lives in the Nitro server (`server/utils/generatorJobs.ts`) and
 * each completed file is written to a job file on the mounted volume. This
 * composable is the page's window onto that job:
 *
 *   - `start()`      → POST the job, get a job id back immediately
 *   - `attach()`     → GET the job's current state (survives a reload/logout)
 *   - `subscribe()`  → open the SSE stream for live progress
 *   - `stop()`       → ask the SERVER to stop (the old client-side abort did
 *                      nothing, because the signal was never passed to $fetch)
 *   - `stage()`      → hand the results to the existing staging tables
 *
 * Nothing here writes to Nextcloud directly. Staging and the later push to
 * production are separate, explicit operator actions.
 *
 * NOTE ON `EventSource`: it cannot send the session cookie's `Authorization`
 * header, but this app authenticates with a COOKIE (`shop_session`), so a
 * native `EventSource` works and needs no token plumbing.
 */

import { ref, computed } from 'vue'

export type JobStatus = 'queued' | 'running' | 'completed' | 'stopped' | 'failed' | 'interrupted'
export type JobPipeline = 'tags' | 'descriptions' | 'captions' | 'both' | 'all'

export interface JobFileResult {
  fileId: string
  fileName: string
  /**
   * File metadata, captured at generation time and stored on the job.
   *
   * This is what lets the page rebuild its rows after a refresh or a re-login:
   * the results carry their own labels, so nothing has to be re-scanned.
   */
  filePath?: string
  fileSize?: number
  mimeType?: string
  lastModified?: string | null
  tags?: string[]
  description?: string
  caption?: string
  success: boolean
  error?: string
  pushed?: boolean
}

/** A selected file, as sent when the job was created. */
export interface JobFileMeta {
  fileId: string
  fileName: string
  filePath?: string
  fileSize?: number
  mimeType?: string
  lastModified?: string | null
}

export interface GeneratorJobState {
  id: string
  status: JobStatus
  pipelines: JobPipeline
  fileIds: string[]
  /** The selection with metadata. Null on job files written before it existed. */
  files: JobFileMeta[] | null
  stopRequested: boolean
  currentIndex: number
  createdAt: string
  updatedAt: string
  startedAt: string | null
  finishedAt: string | null
  error: string | null
  username: string
}

export interface StartJobInput {
  fileIds: string[]
  pipelines: JobPipeline
  /**
   * The selection with its metadata, so the job can rebuild its file list after a
   * refresh or a re-login. Sent alongside `fileIds`, never instead of it.
   */
  files?: Array<{
    file_id: string
    file_name: string
    file_path?: string
    file_size?: number
    mime_type?: string
    last_modified?: string | null
  }>
  /** Per-pipeline options, already shaped by `useGeneratorOptions.buildRequestBody`. */
  options?: Record<string, unknown>
}

export function useGeneratorJob() {
  const job = ref<GeneratorJobState | null>(null)
  const results = ref<Record<string, JobFileResult>>({})
  const running = ref(false)
  const durable = ref(true)
  const error = ref<string | null>(null)
  const loading = ref(false)

  let eventSource: EventSource | null = null

  /**
   * Which job the current stream belongs to.
   *
   * `EventSource` reconnects automatically, and a reconnect can land after the
   * operator has moved on to another job. Without this guard the late reconnect
   * would write results for the WRONG job into the page.
   */
  let subscribedJobId: string | null = null

  const total = computed(() => job.value?.fileIds.length ?? 0)
  const processed = computed(() => Object.keys(results.value).length)
  const succeeded = computed(() => Object.values(results.value).filter((r) => r.success).length)
  const failed = computed(() => processed.value - succeeded.value)
  const isLive = computed(() => running.value || job.value?.status === 'running')

  /** Results for one file, or undefined when it has not been processed yet. */
  function resultFor(fileId: string | number): JobFileResult | undefined {
    return results.value[String(fileId)]
  }

  function hasTags(fileId: string | number): boolean {
    return (resultFor(fileId)?.tags?.length ?? 0) > 0
  }

  function hasDescription(fileId: string | number): boolean {
    return !!resultFor(fileId)?.description
  }

  function hasCaption(fileId: string | number): boolean {
    return !!resultFor(fileId)?.caption
  }

  /**
   * Load a job's current state. This is what makes a run survivable: after a
   * reload or a re-login, the page calls this and the results come back from
   * the volume rather than from browser memory.
   */
  async function attach(jobId: string): Promise<boolean> {
    loading.value = true
    error.value = null
    try {
      const data: any = await $fetch(`/api/settings/rag-index/generator-jobs/${jobId}`)
      job.value = data.job
      durable.value = data.durable !== false
      running.value = data.running === true

      results.value = {}
      for (const result of data.results as JobFileResult[]) {
        results.value[result.fileId] = result
      }

      // Re-open the stream only if the server says a worker is alive. Connecting
      // to a finished job would just waste a connection.
      if (running.value) subscribe(jobId)
      return true
    } catch (e: any) {
      error.value = e?.data?.statusMessage || e?.message || 'Could not load the job'
      return false
    } finally {
      loading.value = false
    }
  }

  /** Start a new job. Resolves as soon as the job EXISTS, not when it finishes. */
  async function start(input: StartJobInput): Promise<string | null> {
    loading.value = true
    error.value = null
    try {
      const data: any = await $fetch('/api/settings/rag-index/generator-jobs', {
        method: 'POST',
        body: {
          file_ids: input.fileIds,
          // Metadata travels ALONGSIDE the ids, never instead of them, so a
          // caller that sends only ids still works.
          files: input.files,
          pipelines: input.pipelines,
          ...input.options,
        },
      })

      await attach(data.jobId)
      return data.jobId
    } catch (e: any) {
      error.value = e?.data?.statusMessage || e?.message || 'Could not start the job'
      return null
    } finally {
      loading.value = false
    }
  }

  /**
   * Open the live progress stream. Safe to call more than once.
   *
   * ⚠️ The server must name every frame (`event: progress`, `event: result`,
   * `event: status`). `EventSource` sends an UNNAMED frame to the generic
   * `message` event and **ignores it for every named listener** — so a bare
   * `data: {…}` reaches none of the three handlers below, and the page appears
   * frozen until a manual refresh re-reads the job. That is exactly the bug this
   * comment now guards against; see `events.get.ts`.
   */
  function subscribe(jobId: string): void {
    unsubscribe()

    const url = `/api/settings/rag-index/generator-jobs/${jobId}/events`
    eventSource = new EventSource(url)

    // Remember which job this stream belongs to, so a stale reconnect cannot
    // write results for a job the operator has since moved on from.
    subscribedJobId = jobId

    eventSource.addEventListener('progress', (event) => {
      const data = JSON.parse(event.data)
      if (job.value) job.value.currentIndex = (data.current ?? 1) - 1
    })

    eventSource.addEventListener('result', (event) => {
      const data = JSON.parse(event.data)
      const result = data.result as JobFileResult | undefined
      if (result) results.value = { ...results.value, [result.fileId]: result }
    })

    eventSource.addEventListener('status', (event) => {
      const data = JSON.parse(event.data)
      if (data.job) {
        job.value = { ...job.value, ...data.job } as GeneratorJobState
        running.value = data.job.status === 'running' || data.job.status === 'queued'
      }
      if (!running.value) unsubscribe()
    })

    // A dropped stream is not a failed run — the server keeps going regardless.
    // But `EventSource` retries on its own, and a retry against a job that has
    // FINISHED would hang open, so verify with one cheap GET instead of trusting
    // the reconnect. This is the safety net for the case where a frame is missed
    // entirely (a dropped connection mid-run, a proxy buffer flush, a server
    // restart): without it the page would sit at a stale count forever.
    eventSource.onerror = () => {
      void reconcileAfterDisconnect(jobId)
    }
  }

  /**
   * After a stream error, ask the server where the job actually is.
   *
   * One GET, not a poll. If the job is still running the stream will reconnect on
   * its own and this simply corrects the numbers; if it has finished, the page
   * stops showing a spinner for work that is already done.
   */
  async function reconcileAfterDisconnect(jobId: string): Promise<void> {
    if (subscribedJobId !== jobId) return
    try {
      const data: any = await $fetch(`/api/settings/rag-index/generator-jobs/${jobId}`)
      if (subscribedJobId !== jobId) return

      job.value = data.job
      running.value = data.running === true

      results.value = {}
      for (const result of data.results as JobFileResult[]) {
        results.value[result.fileId] = result
      }

      // Finished: close the stream so no reconnect can reopen it.
      if (!running.value) unsubscribe()
    } catch {
      // The job may have been deleted, or the session expired. Leave the current
      // state alone rather than blanking a page that is still showing work.
    }
  }

  function unsubscribe(): void {
    // Clear the id FIRST. `close()` on an EventSource that was already open can
    // still fire an error, and that handler checks this id to decide whether the
    // stream is still ours — leaving it set would let a deliberate close trigger
    // a pointless reconcile GET.
    subscribedJobId = null
    if (eventSource) {
      eventSource.close()
      eventSource = null
    }
  }

  /** Ask the server to stop after the file in flight. */
  async function stop(): Promise<boolean> {
    if (!job.value) return false
    try {
      await $fetch(`/api/settings/rag-index/generator-jobs/${job.value.id}/stop`, {
        method: 'POST',
      })
      // Refresh rather than assume: the worker reports its own final status.
      await attach(job.value.id)
      return true
    } catch (e: any) {
      error.value = e?.data?.statusMessage || e?.message || 'Could not stop the job'
      return false
    }
  }

  /**
   * Hand the job's results to the existing staging tables.
   *
   * This is the operator's decision, made here rather than automatically — the
   * run survives a logout precisely because nothing is written until this is
   * pressed. Review and the final push to production are unchanged.
   */
  async function stage(fileIds?: string[]): Promise<{ filesStaged: number } | null> {
    if (!job.value) return null
    try {
      const data: any = await $fetch(
        `/api/settings/rag-index/generator-jobs/${job.value.id}/push`,
        { method: 'POST', body: { file_ids: fileIds } }
      )
      await attach(job.value.id)
      return { filesStaged: data.filesStaged ?? 0 }
    } catch (e: any) {
      error.value = e?.data?.statusMessage || e?.message || 'Could not stage the results'
      return null
    }
  }

  /**
   * Delete the current job AND its results.
   *
   * WHY THE SERVER IS INVOLVED
   * --------------------------
   * Clearing the page used to be enough, because the results lived in browser
   * memory. They now live in a job file on the volume, so clearing the page alone
   * left the file behind — and a refresh restored everything the operator had
   * just cleared.
   *
   * The local state is cleared FIRST and unconditionally, so the UI is responsive
   * even if the delete fails; the error is then surfaced rather than swallowed.
   */
  async function destroy(): Promise<boolean> {
    const jobId = job.value?.id
    if (!jobId) return false

    // Close the stream BEFORE deleting, or the server's final `status` frame
    // arrives for a job that no longer exists and re-populates the page.
    unsubscribe()

    job.value = null
    results.value = {}
    running.value = false

    try {
      await $fetch(`/api/settings/rag-index/generator-jobs/${jobId}`, { method: 'DELETE' })
      return true
    } catch (e: any) {
      // A 409 means the job is still running — the server refuses to orphan a
      // live worker. Report it; the caller decides whether to stop first.
      error.value = e?.data?.statusMessage || e?.message || 'Could not delete the job'
      return false
    }
  }

  /** Recent jobs for this operator, so a run can be found after a restart. */
  async function listRecent(limit = 10): Promise<GeneratorJobState[]> {
    try {
      const data: any = await $fetch('/api/settings/rag-index/generator-jobs', {
        query: { limit },
      })
      durable.value = data.durable !== false
      return (data.jobs || []) as GeneratorJobState[]
    } catch {
      return []
    }
  }

  return {
    job,
    results,
    running,
    durable,
    error,
    loading,
    total,
    processed,
    succeeded,
    failed,
    isLive,
    resultFor,
    hasTags,
    hasDescription,
    hasCaption,
    attach,
    start,
    subscribe,
    unsubscribe,
    stop,
    stage,
    /** Delete the job and its results, on the server as well as locally. */
    destroy,
    listRecent,
  }
}