// Add message to an annotation thread
import { db } from '~/lib/db'
import { annotations, annotationMessages } from '~/lib/annotations-schema'
import { userAccounts } from '~/lib/auth-schema'
import { galleryAccess } from '~/lib/gallery-schema'
import { broadcastToAnnotation, broadcastToGallery } from '~/server/utils/eventBus'
import { notifyDashboardOfThreadChange } from '~/server/utils/dashboardNotifier'
import { broadcastToMyActivity, hasMyActivityClient } from '~/server/utils/myActivityBus'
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

    const body = await readBody(event)
    const { message } = body

    if (!message || typeof message !== 'string' || message.trim().length === 0) {
      throw createError({ statusCode: 400, statusMessage: 'Message is required' })
    }

    // Get the annotation to verify access
    const annotationResult = await db
      .select()
      .from(annotations)
      .where(eq(annotations.id, annotationId))
      .limit(1)

    if (!annotationResult[0]) {
      throw createError({ statusCode: 404, statusMessage: 'Annotation not found' })
    }

    const annotation = annotationResult[0]

    // Resolved threads are frozen — no new messages
    if (annotation.isResolved) {
      throw createError({ statusCode: 403, statusMessage: 'This thread is resolved and no longer accepts messages' })
    }

    // Check user has access to this gallery
    const hasAccess = await checkGalleryAccess(event, annotation.galleryId, user)
    if (!hasAccess) {
      throw createError({ statusCode: 403, statusMessage: 'You do not have access to this annotation' })
    }

    // Insert new message
    const newMessage = await db
      .insert(annotationMessages)
      .values({
        annotationId,
        userId: user.id,
        message,
      })
      .returning({
        id: annotationMessages.id,
        annotationId: annotationMessages.annotationId,
        userId: annotationMessages.userId,
        message: annotationMessages.message,
        createdAt: annotationMessages.createdAt,
      })

    // Fetch user info for the message
    const userInfo = await db
      .select({
        userName: userAccounts.nextcloudUid,
        displayName: userAccounts.nextcloudUid,
      })
      .from(userAccounts)
      .where(eq(userAccounts.id, user.id))
      .limit(1)

    const messageData = {
      ...newMessage[0],
      userName: userInfo[0]?.userName || '',
      displayName: userInfo[0]?.displayName || '',
      isEdited: false,
      editedAt: null,
    }

    // Broadcast to all connected clients viewing this annotation (thread-level)
    broadcastToAnnotation(annotationId, {
      type: 'new_message',
      message: messageData,
    })

    // Also broadcast to gallery-level channel (for thread list badge updates)
    broadcastToGallery(annotation.galleryId, Number(annotation.fileId), {
      type: 'new_message',
      annotationId,
      message: messageData,
    })

    // Notify connected dashboard users (per-viewer, gallery-access-aware) so their
    // unread counters update without a full list refetch
    await notifyDashboardOfThreadChange(
      { id: annotationId, galleryId: annotation.galleryId, fileId: annotation.fileId, userId: annotation.userId },
      'unread_delta'
    )

    // Push the new message to guests watching this thread on their "My Activity"
    // dashboard so the chat list updates live (badge + preview + ordering).
    // Only participants with an open my-activity connection receive it.
    const participants = await getThreadParticipantIds(annotationId)
    for (const participantId of participants) {
      if (participantId === user.id) continue // sender already appended optimistically
      if (!hasMyActivityClient(participantId)) continue
      broadcastToMyActivity(participantId, {
        type: 'new_message',
        annotationId,
        galleryId: annotation.galleryId,
        fileId: Number(annotation.fileId),
        message: messageData,
      })
    }

    return messageData
  } catch (error: any) {
    if (error.statusCode) throw error
    throw createError({ statusCode: 500, statusMessage: error.message || 'Failed to add message' })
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

// Helper to check gallery access
async function checkGalleryAccess(event: any, galleryId: number, user: any): Promise<boolean> {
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
