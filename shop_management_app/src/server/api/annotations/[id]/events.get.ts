// SSE endpoint for annotation thread events
// Maintains persistent connection and broadcasts new messages

import { addClient, removeClient } from '~/server/utils/eventBus'
import { db } from '~/lib/db'
import { annotations } from '~/lib/annotations-schema'
import { galleryAccess } from '~/lib/gallery-schema'
import { eq, and } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const user = event.context.user
  if (!user) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  const annotationId = parseInt(getRouterParam(event, 'id') || '0', 10)

  if (!annotationId || isNaN(annotationId)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid annotation ID' })
  }

  // Verify annotation exists and user has access
  const annotationResult = await db
    .select()
    .from(annotations)
    .where(eq(annotations.id, annotationId))
    .limit(1)

  if (!annotationResult[0]) {
    throw createError({ statusCode: 404, statusMessage: 'Annotation not found' })
  }

  const annotation = annotationResult[0]

  // Check gallery access
  const hasAccess = await checkGalleryAccess(annotation.galleryId, user)
  if (!hasAccess) {
    throw createError({ statusCode: 403, statusMessage: 'You do not have access to this annotation' })
  }

  const res = event.node.res

  // Set SSE headers
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no', // Disable nginx buffering
  })
  res.flushHeaders()

  // Send initial connection event
  res.write(`data: ${JSON.stringify({ type: 'connected', annotationId })}\n\n`)

  // Register client in event bus
  addClient(annotationId, res)
  console.log(`[SSE] Client connected to annotation ${annotationId}`)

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
    removeClient(annotationId, res)
    console.log(`[SSE] Client disconnected from annotation ${annotationId}`)
  }

  event.node.req.on('close', cleanup)
  res.on('close', cleanup)

  // Keep the handler alive — never resolve; the response stays open
  // until the client disconnects
  await new Promise<void>((resolve) => {
    event.node.req.on('close', resolve)
  })
})

// Helper to check gallery access
async function checkGalleryAccess(galleryId: number, user: any): Promise<boolean> {
  if (user.role === 'admin' || user.role === 'user') {
    return true
  }
  // For guests, check both allowedGalleryIds AND bre_gallery_access table
  const allowedIds = user.allowedGalleryIds || []
  if (allowedIds.includes(galleryId)) {
    return true
  }
  // Check gallery access table for guest user
  const accessRows = await db
    .select()
    .from(galleryAccess)
    .where(
      and(
        eq(galleryAccess.galleryId, galleryId),
        eq(galleryAccess.guestUserId, user.id)
      )
    )
    .limit(1)
  return accessRows.length > 0
}