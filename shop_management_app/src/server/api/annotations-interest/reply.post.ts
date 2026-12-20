// Reply to an annotation thread (admin/user only)
import { db } from '~/lib/db'
import { annotationMessages, annotations } from '~/lib/annotations-schema'
import { userAccounts } from '~/lib/auth-schema'
import { galleries } from '~/lib/gallery-schema'
import { broadcastToAnnotation, broadcastToGallery } from '~/server/utils/eventBus'
import { notifyDashboardOfThreadChange } from '~/server/utils/dashboardNotifier'
import { broadcastToMyActivity, hasMyActivityClient } from '~/server/utils/myActivityBus'
import { eq, and, sql } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const user = event.context.user
  if (!user) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  // Reject guests - only admin/user can access this endpoint
  if (user.role === 'guest') {
    throw createError({ statusCode: 403, statusMessage: 'Guests cannot access this endpoint' })
  }

  const body = await readBody(event)
  const annotationId = body?.annotationId ? parseInt(String(body.annotationId), 10) : 0
  const message = body?.message ? String(body.message) : ''

  if (!annotationId || !message) {
    throw createError({ statusCode: 400, statusMessage: 'annotationId and message are required' })
  }

  // Get the annotation to verify it exists and get gallery info
  const annotationRows = await db
    .select({
      id: annotations.id,
      galleryId: annotations.galleryId,
      fileId: annotations.fileId,
      userId: annotations.userId,
    })
    .from(annotations)
    .where(eq(annotations.id, annotationId))
    .limit(1)

  if (annotationRows.length === 0) {
    throw createError({ statusCode: 404, statusMessage: 'Annotation not found' })
  }

  const annotation = annotationRows[0]

  // Check user has access to this gallery
  if (user.role !== 'admin' && user.role !== 'user') {
    const allowedIds = user.allowedGalleryIds || []
    if (!allowedIds.includes(annotation.galleryId)) {
      throw createError({ statusCode: 403, statusMessage: 'You do not have access to this gallery' })
    }
  }

  // Insert the reply message with admin's userId
  const [newMessage] = await db
    .insert(annotationMessages)
    .values({
      annotationId: annotationId,
      userId: user.id,
      message: message,
    })
    .returning({
      id: annotationMessages.id,
      annotationId: annotationMessages.annotationId,
      userId: annotationMessages.userId,
      message: annotationMessages.message,
      createdAt: annotationMessages.createdAt,
    })

  // Fetch user info for the reply
  const userInfo = await db
    .select({
      userName: userAccounts.nextcloudUid,
      displayName: userAccounts.nextcloudUid,
    })
    .from(userAccounts)
    .where(eq(userAccounts.id, user.id))
    .limit(1)

  const messageData = {
    ...newMessage,
    userName: userInfo[0]?.userName || '',
    displayName: userInfo[0]?.displayName || '',
    isEdited: false,
    editedAt: null,
  }

  // Broadcast to all connected clients viewing this annotation (SSE)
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
  // dashboard so their chat list updates live (badge + preview + ordering).
  const participants = await db.execute(sql`
    SELECT user_id FROM bre_annotations WHERE id = ${annotationId}
    UNION
    SELECT user_id FROM bre_annotation_messages WHERE annotation_id = ${annotationId}
  `)
  for (const row of (participants.rows as any[])) {
    const participantId = Number(row.user_id)
    if (participantId === user.id) continue // sender already has the message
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
})
