// SSE endpoint for the guest "My Activity" dashboard
//
// Two responsibilities:
//  1. Live unread-counter updates: guests register in the SAME per-user
//     dashboard channel map as admins/users (keyed by user id), so the existing
//     per-viewer dashboardNotifier pushes authoritative unread counts to them.
//  2. Live message events for the chat list: `new_message` events are pushed
//     for threads the guest participates in, so the Messages tab updates
//     (badge + preview + ordering) without a page reload.

import { addDashboardClient, removeDashboardClient } from '~/server/utils/eventBus'
import { addMyActivityClient, removeMyActivityClient } from '~/server/utils/myActivityBus'

export default defineEventHandler(async (event) => {
  const user = event.context.user
  if (!user) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  const res = event.node.res

  // Set SSE headers
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  })
  res.flushHeaders()

  // Send initial connection event
  res.write(`data: ${JSON.stringify({ type: 'connected' })}\n\n`)

  // Register client in this user's dashboard channel (per-user, since unread
  // counters are computed per-viewer)
  addDashboardClient(user.id, res)
  // Also register in the my-activity channel so `new_message` events reach the
  // guest's Messages tab live
  addMyActivityClient(user.id, res)
  console.log(`[SSE-my-activity] Client connected for user ${user.id}`)

  // Heartbeat to keep connection alive (every 30 seconds)
  const heartbeat = setInterval(() => {
    try {
      res.write(': heartbeat\n\n')
    } catch (e) {
      // Connection closed, cleanup happens in the 'close' handler
    }
  }, 30000)

  // Cleanup on client disconnect
  const cleanup = () => {
    clearInterval(heartbeat)
    removeDashboardClient(user.id, res)
    removeMyActivityClient(user.id, res)
    console.log(`[SSE-my-activity] Client disconnected for user ${user.id}`)
  }

  event.node.req.on('close', cleanup)
  res.on('close', cleanup)

  // Keep the handler alive until the client disconnects
  await new Promise<void>((resolve) => {
    event.node.req.on('close', resolve)
  })
})