/**
 * Server-side generator job store.
 *
 * WHY THIS EXISTS
 * ----------------
 * The generator loop used to live in the browser: `tags.vue` ran a `for` loop
 * that awaited one HTTP request per file, and stored every result in a Nuxt
 * `useState()` Map. That has three consequences, all of them data loss:
 *
 *   1. Navigating away, logging out, or closing the tab kills the loop.
 *   2. Nothing is written to the database until the operator presses "Stage",
 *      so every generated tag/description/caption from the run is discarded —
 *      having already cost real LLM spend.
 *   3. There is no way to see what a run did once the page is gone.
 *
 * The loop now runs HERE, in the Nitro server process, and every completed file
 * is appended to a job record on the mounted Docker volume. The browser becomes
 * a viewer: it subscribes to progress and can be closed at any time without
 * affecting the run.
 *
 * WHERE RESULTS LIVE
 * ------------------
 *   - JSON on the volume (default `/app/data/generator-jobs/`, override with
 *     GENERATOR_JOBS_DIR). This is the durable copy. No new database table —
 *     nothing here touches Nextcloud.
 *   - A process-local `Map` for the job that is RUNNING, because an async loop
 *     cannot be resumed inside a JSON file. On boot any `running` job found on
 *     disk is marked `interrupted` rather than silently resumed: resuming would
 *     mean guessing how far the previous process got.
 *
 * This mirrors `aiSettings.ts` — same volume, same atomic write (temp file +
 * rename), same "read the file fresh" access pattern.
 *
 * PUSHING TO NEXTCLOUD IS A SEPARATE, EXPLICIT ACT
 * ------------------------------------------------
 * Nothing in this file writes to the database. Moving a job's results into
 * Nextcloud (`oc_systemtag`, `bre_descriptions`, `bre_captions`) still goes
 * through `staging/push` → `staging/push-to-db`, and only when the operator
 * chooses to.
 */

import { promises as fs, accessSync, constants } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

/** Which pipeline a job produces. Mirrors the `type` values of staging/push-to-db. */
export type JobPipeline = 'tags' | 'descriptions' | 'captions' | 'both' | 'all'

export type JobStatus = 'queued' | 'running' | 'completed' | 'stopped' | 'failed' | 'interrupted'

/** One file's outcome inside a job. */
export interface JobFileResult {
  fileId: string
  fileName: string
  /**
   * The file's metadata, captured at generation time.
   *
   * WHY THIS IS STORED ON THE RESULT
   * -------------------------------
   * The generator page renders a ROW PER FILE, and a row needs a name, a path and
   * a thumbnail. Until now the only source for those was the browser's selection
   * (`useTagPipeline`), which lives in memory and is gone after a refresh — so a
   * restored job had results but nothing to render them against, and the page came
   * back EMPTY.
   *
   * Storing it here means the job is self-describing: the results carry their own
   * labels, and the page can rebuild the list from the job alone.
   *
   * `filePath` is the FRONTEND path (`/Tom/Bre/Artwork/...`), not the internal
   * `oc_filecache` path — the same distinction that broke the tree picker.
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
  /** Set once the operator has pushed this file's result to Nextcloud. */
  pushed?: boolean
}

/**
 * A selected file, as captured when the job was created.
 *
 * Optional on the job for backwards compatibility: job files written before this
 * field existed simply do not have it, and the page falls back to the bare id.
 */
export interface JobFileMeta {
  fileId: string
  fileName: string
  filePath?: string
  fileSize?: number
  mimeType?: string
  lastModified?: string | null
}

/** The per-run options the operator picked. All optional — resolved server-side. */
export interface JobOptions {
  maxTags?: number
  maxSentences?: number
  maxChars?: number
  temperature?: number
  maxTokens?: number
  thinkingEnabled?: boolean
  customPrompt?: string
}

export interface GeneratorJob {
  id: string
  /** Owning user. Jobs are never shared between users. */
  userId: number
  username: string
  pipelines: JobPipeline
  fileIds: string[]
  /**
   * The selection as the operator made it, with metadata.
   *
   * This is what lets the generator page rebuild its file list after a refresh or
   * a re-login WITHOUT re-scanning: the job remembers what was selected, and
   * `results` remembers what came back for each of them.
   */
  files?: JobFileMeta[]
  options: JobOptions
  status: JobStatus
  /** 0-based index of the file currently being processed. */
  currentIndex: number
  results: Record<string, JobFileResult>
  /** Populated when the whole run fails, or when a restart interrupted it. */
  error?: string
  createdAt: string
  updatedAt: string
  startedAt?: string
  finishedAt?: string
  /** True once the operator asked to stop. The loop checks this between files. */
  stopRequested: boolean
}

/**
 * Per-job runtime state, keyed by job id.
 *
 * A running job is held in BOTH this Map and on disk. The Map entry is what the
 * loop actually drives; the disk copy is the record. Keeping them separate is
 * deliberate: the loop must not have to re-read JSON between files.
 */
interface RunningJob {
  job: GeneratorJob
  /** Signals the worker to stop; checked between files. */
  controller: AbortController
  stopRequested: boolean
}

const running = new Map<string, RunningJob>()

// ---------------------------------------------------------------------------
// Storage location
// ---------------------------------------------------------------------------

const CONTAINER_DIR = '/app/data/generator-jobs'

/**
 * Directory for job files on the mounted volume.
 *
 * The same writability probe `aiSettings.ts` uses: `/app/data` exists in the
 * container (the `app-data` volume), and in local dev it usually does not, so
 * development falls back to a project-local `.data` directory.
 *
 * ⚠️ If neither location is writable, jobs still RUN but are not DURABLE.
 * `isDurable()` reports which is in effect so the UI can say so instead of
 * silently implying a restart is safe.
 */
export function getJobsDir(): string {
  if (process.env.GENERATOR_JOBS_DIR) return process.env.GENERATOR_JOBS_DIR
  try {
    accessSync(path.dirname(CONTAINER_DIR), constants.W_OK)
    return CONTAINER_DIR
  } catch {
    return path.join(process.cwd(), '.data', 'generator-jobs')
  }
}

/** True when job files land on the container volume rather than ephemeral disk. */
export function isDurable(): boolean {
  return getJobsDir() === CONTAINER_DIR
}

function jobPath(jobId: string): string {
  return path.join(getJobsDir(), `${jobId}.json`)
}

/**
 * Atomic write: temp file then rename, exactly as `saveAiSettings` does.
 *
 * A generator run is long, so a reader is likely to be reading while a write
 * happens. `rename` is atomic on POSIX, so a reader sees either the old file or
 * the new one, never a half-written job.
 */
async function writeAtomic(file: string, data: unknown): Promise<void> {
  const dir = path.dirname(file)
  await fs.mkdir(dir, { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf-8')
  await fs.rename(tmp, file)
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

/** Persist one job. Called after every completed file, not only at the end. */
export async function persistJob(job: GeneratorJob): Promise<void> {
  try {
    await writeAtomic(jobPath(job.id), job)
  } catch (error: any) {
    // A failed write must never kill the run — the operator would lose the
    // remaining files as well as the ones already done. Report and continue.
    console.error(`[generatorJobs] Failed to persist job ${job.id}:`, error?.message)
  }
}

/** Load one job from disk, or null when it does not exist / cannot be parsed. */
export async function loadJob(jobId: string): Promise<GeneratorJob | null> {
  try {
    const raw = await fs.readFile(jobPath(jobId), 'utf-8')
    return JSON.parse(raw) as GeneratorJob
  } catch (error: any) {
    if (error?.code === 'ENOENT') return null
    console.error(`[generatorJobs] Could not read job ${jobId}:`, error?.message)
    return null
  }
}

/**
 * Delete a job's record from the volume.
 *
 * WHY THIS EXISTS
 * ---------------
 * "Clear All" used to wipe the browser-side Maps and that was the end of it,
 * because the results lived nowhere else. Once the results moved to a job file on
 * the volume, clearing the page left the FILE behind — so a refresh brought
 * everything back, which is exactly what "Clear All no longer deletes the
 * generated captions/descriptions/tags" describes.
 *
 * A running job is refused rather than deleted. Deleting the record under a live
 * worker would orphan it: the loop keeps writing to a path that no longer exists,
 * and the operator loses the run with no explanation. Stop it first.
 */
export async function deleteJob(jobId: string): Promise<'deleted' | 'not-found' | 'running'> {
  const entry = running.get(jobId)
  if (entry) return 'running'

  try {
    await fs.unlink(jobPath(jobId))
    return 'deleted'
  } catch (error: any) {
    if (error?.code === 'ENOENT') return 'not-found'
    console.error(`[generatorJobs] Could not delete job ${jobId}:`, error?.message)
    throw error
  }
}

/**
 * Delete every job belonging to a user.
 *
 * Returns the ids actually removed, so the caller can report what happened rather
 * than asserting success. Running jobs are skipped and reported separately.
 */
export async function deleteJobsForUser(
  userId: number
): Promise<{ deleted: string[]; running: string[] }> {
  const deleted: string[] = []
  const runningIds: string[] = []

  let names: string[]
  try {
    names = await fs.readdir(getJobsDir())
  } catch {
    return { deleted, running: runningIds }
  }

  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const jobId = name.replace(/\.json$/, '')

    const job = await loadJob(jobId)
    if (!job || job.userId !== userId) continue

    if (running.has(jobId)) {
      runningIds.push(jobId)
      continue
    }

    const result = await deleteJob(jobId)
    if (result === 'deleted') deleted.push(jobId)
  }

  return { deleted, running: runningIds }
}

/**
 * List jobs for one user, newest first.
 *
 * Reads the directory rather than an index file: an index would need its own
 * locking story, and a directory listing is authoritative by construction.
 * Capped — a long-lived instance could otherwise accumulate thousands of files.
 */
export async function listJobs(userId: number, limit = 20): Promise<GeneratorJob[]> {
  let names: string[]
  try {
    names = await fs.readdir(getJobsDir())
  } catch {
    return []
  }

  const jobs: GeneratorJob[] = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const job = await loadJob(name.replace(/\.json$/, ''))
    if (job && job.userId === userId) jobs.push(job)
  }

  jobs.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
  return jobs.slice(0, limit)
}

/**
 * On boot, mark anything left `running` or `queued` as `interrupted`.
 *
 * This is the honest answer to "what happens on a restart": the previous
 * process died mid-run, its in-memory loop is gone, and the results already
 * written are kept. Claiming to resume would be a lie; discarding would throw
 * away paid output.
 */
export async function reconcileInterruptedJobs(): Promise<number> {
  let names: string[]
  try {
    names = await fs.readdir(getJobsDir())
  } catch {
    return 0
  }

  let reconciled = 0
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const job = await loadJob(name.replace(/\.json$/, ''))
    if (!job) continue
    if (job.status !== 'running' && job.status !== 'queued') continue

    job.status = 'interrupted'
    job.error =
      'The server restarted while this run was in progress. Results completed before the restart are kept; the remaining files were not processed.'
    job.finishedAt = new Date().toISOString()
    job.updatedAt = job.finishedAt
    await persistJob(job)
    reconciled++
  }

  if (reconciled > 0) {
    console.warn(`[generatorJobs] Marked ${reconciled} interrupted job(s) after restart`)
  }
  return reconciled
}

// ---------------------------------------------------------------------------
// Progress listeners (the SSE fan-out)
// ---------------------------------------------------------------------------

export interface GeneratorJobEvent {
  type: 'progress' | 'result' | 'status'
  jobId: string
  /** 1-based, so the UI can show "3 of 12" without adding one everywhere. */
  current?: number
  total?: number
  result?: JobFileResult
  job?: GeneratorJob
}

type JobListener = (event: GeneratorJobEvent) => void
const listeners = new Map<string, Set<JobListener>>()

export function addJobListener(jobId: string, listener: JobListener): void {
  if (!listeners.has(jobId)) listeners.set(jobId, new Set())
  listeners.get(jobId)!.add(listener)
}

export function removeJobListener(jobId: string, listener: JobListener): void {
  const set = listeners.get(jobId)
  if (!set) return
  set.delete(listener)
  if (set.size === 0) listeners.delete(jobId)
}

function emit(event: GeneratorJobEvent): void {
  const set = listeners.get(event.jobId)
  if (!set) return
  for (const listener of set) {
    try {
      listener(event)
    } catch (error: any) {
      console.error(`[generatorJobs] Listener threw for job ${event.jobId}:`, error?.message)
    }
  }
}

// ---------------------------------------------------------------------------
// Job lifecycle
// ---------------------------------------------------------------------------

export interface CreateJobInput {
  userId: number
  username: string
  pipelines: JobPipeline
  fileIds: string[]
  /**
   * The selection with its metadata. Stored on the job so the page can rebuild
   * its file list after a refresh or a re-login without re-scanning.
   */
  files?: JobFileMeta[]
  options?: JobOptions
}

/**
 * Create a job and start its worker WITHOUT awaiting it.
 *
 * The endpoint returns as soon as the job exists, which is the whole point: the
 * HTTP request is no longer tied to the length of the run.
 */
export function createAndStartJob(input: CreateJobInput): GeneratorJob {
  const now = new Date().toISOString()
  const job: GeneratorJob = {
    id: randomUUID(),
    userId: input.userId,
    username: input.username,
    pipelines: input.pipelines,
    fileIds: input.fileIds,
    files: input.files,
    options: input.options || {},
    status: 'queued',
    currentIndex: 0,
    results: {},
    createdAt: now,
    updatedAt: now,
    stopRequested: false,
  }

  const entry: RunningJob = { job, controller: new AbortController(), stopRequested: false }
  running.set(job.id, entry)

  // Fire and forget on purpose. Every error path inside `runJob` records the
  // failure on the job rather than rejecting, so an unhandled rejection here
  // could only mean a job that looks stuck.
  void runJob(entry)

  return job
}

/** Ask a job to stop after the file currently in flight. */
export function requestJobStop(jobId: string): boolean {
  const entry = running.get(jobId)
  if (!entry) return false
  entry.stopRequested = true
  entry.job.stopRequested = true
  entry.controller.abort()
  return true
}

/** True when a job's worker is alive in THIS process. */
export function isJobRunning(jobId: string): boolean {
  return running.has(jobId)
}

/**
 * Whether the worker should carry on with the next file.
 * Checks both the flag and the abort signal, because either can arrive first.
 */
function shouldContinue(entry: RunningJob): boolean {
  return !entry.stopRequested && !entry.controller.signal.aborted
}

/** The worker body. Jobs are created through `createAndStartJob`, never hand-built. */
async function runJob(entry: RunningJob): Promise<void> {
  const { job } = entry

  job.status = 'running'
  job.startedAt = new Date().toISOString()
  job.updatedAt = job.startedAt
  await persistJob(job)
  emit({ type: 'status', jobId: job.id, job: { ...job } })

  try {
    // Resolve AI settings, prompts and credentials ONCE for the whole job.
    // Doing it per file would re-read the settings file thousands of times, and
    // would let a mid-run settings change silently alter a run in flight.
    const { prepareJob } = await import('./generatorRun')
    await prepareJob(job)

    for (let i = job.currentIndex; i < job.fileIds.length; i++) {
      if (!shouldContinue(entry)) {
        job.status = 'stopped'
        break
      }

      // `noUncheckedIndexedAccess` is on, so an index access is `T | undefined`
      // even though the loop bound makes it safe. Read it into a local.
      const fileId = job.fileIds[i]
      if (fileId === undefined) break

      job.currentIndex = i
      emit({ type: 'progress', jobId: job.id, current: i + 1, total: job.fileIds.length })

      const result = await processFile(job, fileId)
      job.results[fileId] = result

      emit({
        type: 'result',
        jobId: job.id,
        current: i + 1,
        total: job.fileIds.length,
        result,
      })

      // Persist after EVERY file. This is what makes a restart or a closed tab
      // survivable, and it is the only reason the disk copy exists.
      job.updatedAt = new Date().toISOString()
      await persistJob(job)
    }

    if (job.status === 'running') job.status = 'completed'
  } catch (error: any) {
    job.status = 'failed'
    job.error = error?.message || 'Unknown error'
    console.error(`[generatorJobs] Job ${job.id} failed:`, error)
  } finally {
    // A stop that landed mid-file is still a stop.
    if (job.status === 'running' && (entry.stopRequested || entry.controller.signal.aborted)) {
      job.status = 'stopped'
    }
    job.updatedAt = new Date().toISOString()
    job.finishedAt = job.updatedAt
    await persistJob(job)
    emit({ type: 'status', jobId: job.id, job: { ...job } })
    running.delete(job.id)
  }
}

/**
 * Per-file work, delegated to `generatorRun` so this module stays free of
 * AI/Nextcloud configuration and can be read on its own.
 */
async function processFile(job: GeneratorJob, fileId: string): Promise<JobFileResult> {
  const { generateForJobFile } = await import('./generatorRun')
  return generateForJobFile(job, fileId)
}