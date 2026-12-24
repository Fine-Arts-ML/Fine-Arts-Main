/**
 * Live progress for one generator job, as Server-Sent Events.
 *
 * This is the piece that makes the page a VIEWER rather than a DRIVER. The
 * browser subscribes, the server pushes `progress` / `result` / `status` events
 * as the run advances, and the connection can be dropped at any moment without
 * affecting the run — which is the entire point of moving the loop server-side.
 *
 * The event shapes match what the old client-side SSE code in
 * `generate-tags-direct` emitted (`progress`, `result`, `complete`), so the
 * page's existing progress UI keeps working. `complete` is sent as a final
 * `status` event carrying the whole job.
 *
 * NOTE on the auth middleware: `/api/` routes are authenticated by
 * `server/middleware/aa-auth.ts` BEFORE this handler runs, so an unauthenticated
 * request never reaches the stream. The session is re-checked here anyway
 * because an SSE connection outlives the request that opened it.
 */

import {
  loadJob,
  addJobListener,
  removeJobListener,
  type GeneratorJobEvent,
} from '~/server/utils/generatorJobs'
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

  const res = event.node.res

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    // Without this, nginx/Cloudflare buffer the stream and nothing arrives
    // until the connection closes — which for a long run means never.
    'X-Accel-Buffering': 'no',
  })

  /**
   * ⚠️ NAMED EVENTS ARE MANDATORY HERE, AND THIS WAS THE BUG.
   *
   * `EventSource` dispatches an UNNAMED frame to the generic `message` event and
   * **ignores it for every named listener**. The client registers
   * `addEventListener('progress' | 'result' | 'status', …)`, so a bare
   * `data: {…}` frame reached none of them — the stream stayed open, the server
   * kept working, and the page never moved until a manual refresh re-read the job
   * from disk.
   *
   * The fix is `event: <type>` on every frame, matching the listener names.
   */
  const send = (payload: any) => {
    try {
      res.write(`event: ${payload.type}\ndata: ${JSON.stringify(payload)}\n\n`)
    } catch {
      // Client already gone; the listener cleanup below handles it.
    }
  }

  // Send the current state immediately. A subscriber that arrives mid-run needs
  // to know where it is without waiting for the next file to finish.
  send({
    type: 'status',
    jobId: job.id,
    job: {
      ...job,
      // Results are deliberately omitted: they came from the GET that preceded
      // this stream, and re-sending them here would double the payload.
      results: {},
    },
  })

  const listener = (update: GeneratorJobEvent) => {
    send(update)

    if (update.type === 'status') {
      const status = update.job?.status
      if (status && status !== 'running' && status !== 'queued') {
        cleanup()
        res.end()
      }
    }
  }

  function cleanup() {
    removeJobListener(jobId, listener)
  }

  addJobListener(jobId, listener)

  // Heartbeat. Proxies and tunnelled connections (this deployment sits behind a
  // Cloudflare Tunnel) drop an idle stream; a comment line every 25s keeps it
  // open without the client having to parse anything.
  const heartbeat = setInterval(() => {
    try {
      res.write(': heartbeat\n\n')
    } catch {
      cleanup()
    }
  }, 25_000)

  // Client disconnect. `req.on('close')` fires for both a deliberate close and
  // a dropped connection; the run itself is untouched either way.
  event.node.req.on('close', () => {
    clearInterval(heartbeat)
    cleanup()
  })

  // Never let the promise resolve into a hanging response: the stream ends when
  // the job does, or when the client goes away.
  return new Promise<void>((resolve) => {
    const check = setInterval(() => {
      if (res.writableEnded) {
        clearInterval(heartbeat)
        clearInterval(check)
        cleanup()
        resolve()
      }
    }, 1000)
  })
})