// Resolve (archive) an annotation thread — permanently freezes it.
// Permission: the thread creator OR any admin/user. Resolution is irreversible.
// Broadcasts `thread_resolved` to all SSE tiers so connected clients update live.

import { db } from '~/lib/db'
import { annotations } from '~/lib/annotations-schema'
import { broadcastToAnnotation, broadcastToGallery } from '~/server/utils/eventBus'
import { notifyDashboardOfThreadChange } from '~/server/utils/dashboardNotifier'
import { broadcastToMyActivity, hasMyActivityClient } from '~/server/utils/myActivityBus'
import { eq, sql } from 'drizzle-orm'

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

    // Load the annotation
    const annotationResult = await db
      .select({
        id: annotations.id,
        galleryId: annotations.galleryId,
        fileId: annotations.fileId,
        userId: annotations.userId,
        isResolved: annotations.isResolved,
      })
      .from(annotations)
      .where(eq(annotations.id, annotationId))
      .limit(1)

    if (!annotationResult[0]) {
      throw createError({ statusCode: 404, statusMessage: 'Annotation not found' })
    }

    const annotation = annotationResult[0]

    // Permission: thread creator OR admin/user (symmetric ownership per product decision)
    if (annotation.userId !== user.id && user.role !== 'admin' && user.role !== 'user') {
      throw createError({ statusCode: 403, statusMessage: 'You can only resolve your own threads' })
    }

    // Already resolved — resolution is permanent
    if (annotation.isResolved) {
      throw createError({ statusCode: 409, statusMessage: 'Thread is already resolved' })
    }

    // Mark as resolved
    await db
      .update(annotations)
      .set({
        isResolved: true,
        resolvedAt: new Date(),
        resolvedBy: user.id,
        updatedAt: new Date(),
      })
      .where(eq(annotations.id, annotationId))

    // --- SSE propagation ---
    const resolvedAt = new Date().toISOString()

    // 1. Thread-level: open thread views show the resolved banner
    broadcastToAnnotation(annotationId, {
      type: 'thread_resolved',
      annotationId,
      galleryId: annotation.galleryId,
      fileId: Number(annotation.fileId),
      resolvedBy: user.id,
      resolvedAt,
    })

    // 2. Gallery-level: thread list views remove the thread from the active list
    broadcastToGallery(annotation.galleryId, Number(annotation.fileId), {
      type: 'thread_resolved',
      annotationId,
      resolvedBy: user.id,
      resolvedAt,
    })

    // 3. Dashboard tier: authoritative unread counters (resolved threads excluded)
    await notifyDashboardOfThreadChange(
      { id: annotationId, galleryId: annotation.galleryId, fileId: annotation.fileId, userId: annotation.userId },
      'unread_delta'
    )

    // 4. My-activity tier: guest chat lists remove the row
    const participants = await getThreadParticipantIds(annotationId)
    for (const participantId of participants) {
      if (!hasMyActivityClient(participantId)) continue
      broadcastToMyActivity(participantId, {
        type: 'thread_resolved',
        annotationId,
        resolvedBy: user.id,
        resolvedAt,
      })
    }

    return { success: true, annotationId }
  } catch (error: any) {
    if (error.statusCode) throw error
    throw createError({ statusCode: 500, statusMessage: error.message || 'Failed to resolve thread' })
  }
})

/**
 * Set of user ids participating in the given thread: the thread author plus
 * everyone who posted a message in it.
 */
async function getThreadParticipantIds(annotationId: number): Promise<number[]> {
  const rows = await db.execute(sql`
    SELECT user_id FROM bre_annotations WHERE id = ${annotationId}
    UNION
    SELECT user_id FROM bre_annotation_messages WHERE annotation_id = ${annotationId}
  `)
  return (rows.rows as any[]).map((r) => Number(r.user_id))
}