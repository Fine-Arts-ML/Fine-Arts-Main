// Mark an annotation thread as read for the current user
// Upserts into bre_annotation_reads with the current timestamp

import { db } from '~/lib/db'
import { annotations, annotationReads } from '~/lib/annotations-schema'
import { galleryAccess } from '~/lib/gallery-schema'
import { notifyDashboardOfThreadChange } from '~/server/utils/dashboardNotifier'
import { eq, and, sql } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  try {
    const user = event.context.user
    if (!user) {
      throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
    }

    const annotationId = parseInt(getRouterParam(event, 'id') || '0', 10)

    if (!annotationId || isNaN(annotationId)) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid annotation ID' })
    }

    // Verify annotation exists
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

    // Upsert read state
    await db
      .insert(annotationReads)
      .values({
        annotationId,
        userId: user.id,
        lastReadAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [annotationReads.annotationId, annotationReads.userId],
        set: { lastReadAt: new Date() },
      })

    // Notify connected dashboard users that this thread was read by the current
    // user (per-viewer, gallery-access-aware). Only relevant for admin/user viewers.
    if (user.role !== 'guest') {
      await notifyDashboardOfThreadChange(
        { id: annotationId, galleryId: annotation.galleryId, fileId: annotation.fileId, userId: annotation.userId },
        'thread_read'
      )
    }

    return { success: true }
  } catch (error: any) {
    if (error.statusCode) throw error
    throw createError({ statusCode: 500, statusMessage: error.message || 'Failed to mark as read' })
  }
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