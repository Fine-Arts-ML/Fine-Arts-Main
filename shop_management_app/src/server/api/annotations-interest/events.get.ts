// SSE endpoint for the Annotations & Interest admin dashboard
// Pushes targeted counter updates (no full list refetch) so the list doesn't
// jump around under heavy traffic.

import { addDashboardClient, removeDashboardClient } from '~/server/utils/eventBus'

export default defineEventHandler(async (event) => {
  const user = event.context.user
  if (!user) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }
  // Only admin/user can access the dashboard
  if (user.role === 'guest') {
    throw createError({ statusCode: 403, statusMessage: 'Guests cannot access' })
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

  // Register client in this user's dashboard channel (per-user, since
  // unread counters are computed per-viewer)
  addDashboardClient(user.id, res)
  console.log(`[SSE-dashboard] Client connected for user ${user.id}`)

  // Heartbeat to keep connection alive (every 30 seconds)
  const heartbeat = setInterval(() => {
    try {
      res.write(': heartbeat\n\n')
    } catch (e) {
      // Connection closed, cleanup will happen in 'close' handler
    }
  }, 30000)

  // Cleanup on client disconnect
  const cleanup = () => {
    clearInterval(heartbeat)
    removeDashboardClient(user.id, res)
    console.log(`[SSE-dashboard] Client disconnected for user ${user.id}`)
  }

  event.node.req.on('close', cleanup)
  res.on('close', cleanup)

  // Keep the handler alive until the client disconnects
  await new Promise<void>((resolve) => {
    event.node.req.on('close', resolve)
  })
})