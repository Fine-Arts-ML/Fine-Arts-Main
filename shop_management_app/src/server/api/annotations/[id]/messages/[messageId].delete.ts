// Delete an annotation message (owner only, within 2 minutes — NO admin exception)
// Annotation threads may contain critical licensing discussions: nobody may
// delete (or edit) a message that is not their own, admins included, and only
// within a short 2-minute grace window.
// The thread-starter (initial) message cannot be deleted — it backs the thread header.
//
// After a successful delete, the deletion is propagated over all SSE tiers:
//   1. Thread-level channel   -> open thread views remove the bubble
//   2. Gallery-level channel  -> thread list views refresh counts/preview
//   3. Dashboard channels     -> authoritative per-viewer unread counters
//   4. My-activity channels   -> guest chat-list preview/count updates

import { db } from '~/lib/db'
import { annotations, annotationMessages } from '~/lib/annotations-schema'
import { broadcastToAnnotation, broadcastToGallery } from '~/server/utils/eventBus'
import { notifyDashboardOfThreadChange } from '~/server/utils/dashboardNotifier'
import { broadcastToMyActivity, hasMyActivityClient } from '~/server/utils/myActivityBus'
import { eq, and, asc, sql } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  try {
    const user = event.context.user
    if (!user) {
      throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
    }

    const annotationId = parseInt(getRouterParam(event, 'id') || '0', 10)
    const messageId = parseInt(getRouterParam(event, 'messageId') || '0', 10)

    if (!annotationId || isNaN(annotationId) || !messageId || isNaN(messageId)) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid annotation or message ID' })
    }

    // Get the message
    const messageResult = await db
      .select({
        id: annotationMessages.id,
        annotationId: annotationMessages.annotationId,
        userId: annotationMessages.userId,
        message: annotationMessages.message,
        createdAt: annotationMessages.createdAt,
      })
      .from(annotationMessages)
      .where(and(
        eq(annotationMessages.id, messageId),
        eq(annotationMessages.annotationId, annotationId)
      ))
      .limit(1)

    if (!messageResult[0]) {
      throw createError({ statusCode: 404, statusMessage: 'Message not found' })
    }

    const msg = messageResult[0]

    // Load the parent annotation (needed for resolved check + access checks + SSE targeting)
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

    // Resolved threads are frozen — no deletes
    if (annotation.isResolved) {
      throw createError({ statusCode: 403, statusMessage: 'This thread is resolved and no longer accepts deletions' })
    }

    // Check ownership — NO admin exception (licensing discussions must not be
    // alterable by anyone but the author)
    if (msg.userId !== user.id) {
      throw createError({ statusCode: 403, statusMessage: 'You can only delete your own messages' })
    }

    // Check the 2-minute grace window
    const createdAt = new Date(msg.createdAt)
    const now = new Date()
    const minutesElapsed = (now.getTime() - createdAt.getTime()) / (1000 * 60)

    if (minutesElapsed > 2) {
      throw createError({ statusCode: 403, statusMessage: 'Messages can only be deleted within 2 minutes of creation' })
    }

    // Thread-starter guard: the initial message backs the thread header
    // (initialMessage) and is rendered separately — deleting it would orphan
    // the thread. Find the oldest message of the thread (ties broken by id).
    const oldestResult = await db
      .select({ id: annotationMessages.id })
      .from(annotationMessages)
      .where(eq(annotationMessages.annotationId, annotationId))
      .orderBy(asc(annotationMessages.createdAt), asc(annotationMessages.id))
      .limit(1)

    if (oldestResult[0] && Number(oldestResult[0].id) === messageId) {
      throw createError({ statusCode: 403, statusMessage: 'The thread starter message cannot be deleted' })
    }

    // Hard delete the message
    await db
      .delete(annotationMessages)
      .where(eq(annotationMessages.id, messageId))

    // --- SSE propagation (after the DB delete succeeds) ---

    // 1. Thread-level: open thread views remove the bubble
    broadcastToAnnotation(annotationId, {
      type: 'message_deleted',
      annotationId,
      messageId,
    })

    // 2. Gallery-level: thread list views refresh counts/preview
    broadcastToGallery(annotation.galleryId, Number(annotation.fileId), {
      type: 'message_deleted',
      annotationId,
      messageId,
    })

    // 3. Dashboard tier: authoritative per-viewer unread counters
    //    (deleted messages drop out of the count query automatically)
    await notifyDashboardOfThreadChange(
      { id: annotationId, galleryId: annotation.galleryId, fileId: annotation.fileId, userId: annotation.userId },
      'unread_delta'
    )

    // 4. My-activity tier: guest chat lists update preview/count live
    const participants = await getThreadParticipantIds(annotationId)
    for (const participantId of participants) {
      if (participantId === user.id) continue // requester's own client already handled it
      if (!hasMyActivityClient(participantId)) continue
      broadcastToMyActivity(participantId, {
        type: 'message_deleted',
        annotationId,
        messageId,
      })
    }

    return { success: true, deletedMessageId: messageId }
  } catch (error: any) {
    if (error.statusCode) throw error
    throw createError({ statusCode: 500, statusMessage: error.message || 'Failed to delete message' })
  }
})

/**
 * Set of user ids participating in the given thread: the thread author plus
 * everyone who posted a message in it. Used to target the my-activity broadcast.
 */
async function getThreadParticipantIds(annotationId: number): Promise<number[]> {
  const rows = await db.execute(sql`
    SELECT user_id FROM bre_annotations WHERE id = ${annotationId}
    UNION
    SELECT user_id FROM bre_annotation_messages WHERE annotation_id = ${annotationId}
  `)
  return (rows.rows as any[]).map((r) => Number(r.user_id))
}