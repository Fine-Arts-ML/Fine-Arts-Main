// SSE endpoint for gallery-image level annotation events
// Used by the thread list view to receive badge updates for ALL threads of an image

import { addGalleryClient, removeGalleryClient } from '~/server/utils/eventBus'
import { db } from '~/lib/db'
import { galleryAccess } from '~/lib/gallery-schema'
import { eq, and } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const user = event.context.user
  if (!user) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  const galleryId = parseInt(getRouterParam(event, 'id') || '0', 10)
  const imageId = parseInt(getRouterParam(event, 'imageId') || '0', 10)

  if (!galleryId || isNaN(galleryId) || !imageId || isNaN(imageId)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid gallery or image ID' })
  }

  // Check gallery access
  const hasAccess = await checkGalleryAccess(galleryId, user)
  if (!hasAccess) {
    throw createError({ statusCode: 403, statusMessage: 'You do not have access to this gallery' })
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
  res.write(`data: ${JSON.stringify({ type: 'connected', galleryId, imageId })}\n\n`)

  // Register client in gallery channel
  addGalleryClient(galleryId, imageId, res)
  console.log(`[SSE-gallery] Client connected to gallery ${galleryId} image ${imageId}`)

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
    removeGalleryClient(galleryId, imageId, res)
    console.log(`[SSE-gallery] Client disconnected from gallery ${galleryId} image ${imageId}`)
  }

  event.node.req.on('close', cleanup)
  res.on('close', cleanup)

  // Keep the handler alive until the client disconnects
  await new Promise<void>((resolve) => {
    event.node.req.on('close', resolve)
  })
})

// Helper to check gallery access
async function checkGalleryAccess(galleryId: number, user: any): Promise<boolean> {
  if (user.role === 'admin' || user.role === 'user') {
    return true
  }
  const allowedIds = user.allowedGalleryIds || []
  if (allowedIds.includes(galleryId)) {
    return true
  }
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