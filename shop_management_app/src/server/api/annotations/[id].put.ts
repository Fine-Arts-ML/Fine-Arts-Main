// Edit annotation (owner only, within 12 hours)
import { db } from '~/lib/db'
import { annotations, annotationMessages } from '~/lib/annotations-schema'
import { userAccounts } from '~/lib/auth-schema'
import { eq } from 'drizzle-orm'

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

    // Get the annotation (with the author's display name for the response)
    const annotationResult = await db
      .select({
        id: annotations.id,
        userId: annotations.userId,
        galleryId: annotations.galleryId,
        fileId: annotations.fileId,
        createdAt: annotations.createdAt,
        userName: userAccounts.nextcloudUid,
      })
      .from(annotations)
      .leftJoin(userAccounts, eq(userAccounts.id, annotations.userId))
      .where(eq(annotations.id, annotationId))
      .limit(1)

    if (!annotationResult[0]) {
      throw createError({ statusCode: 404, statusMessage: 'Annotation not found' })
    }

    const annotation = annotationResult[0]

    // Resolved threads are frozen — no edits
    if (annotation.isResolved) {
      throw createError({ statusCode: 403, statusMessage: 'This thread is resolved and no longer accepts edits' })
    }

    // Check ownership
    if (annotation.userId !== user.id && user.role !== 'admin') {
      throw createError({ statusCode: 403, statusMessage: 'You can only edit your own annotations' })
    }

    // Check 12-hour edit window
    const createdAt = new Date(annotation.createdAt)
    const now = new Date()
    const hoursElapsed = (now.getTime() - createdAt.getTime()) / (1000 * 60 * 60)

    if (hoursElapsed > 12) {
      throw createError({ statusCode: 403, statusMessage: 'Annotations can only be edited within 12 hours of creation' })
    }

    // Get the first message (initial message)
    const messagesResult = await db
      .select({
        id: annotationMessages.id,
        message: annotationMessages.message,
      })
      .from(annotationMessages)
      .where(eq(annotationMessages.annotationId, annotationId))
      .orderBy(annotationMessages.createdAt)
      .limit(1)

    if (!messagesResult[0]) {
      throw createError({ statusCode: 404, statusMessage: 'Initial message not found' })
    }

    // Update the first message
    await db
      .update(annotationMessages)
      .set({ message, updatedAt: new Date() })
      .where(eq(annotationMessages.id, messagesResult[0].id))

    // Mark annotation as edited
    await db
      .update(annotations)
      .set({ isEdited: true, editedAt: new Date() })
      .where(eq(annotations.id, annotationId))

    // Return updated annotation with messages — full thread shape matching the
    // GET endpoints, so clients can replace the local thread object without
    // losing fields (initialMessage, messageCount, lastMessageAt, ...).
    const allMessages = await db
      .select({
        id: annotationMessages.id,
        annotationId: annotationMessages.annotationId,
        userId: annotationMessages.userId,
        userName: userAccounts.nextcloudUid,
        displayName: userAccounts.nextcloudUid,
        message: annotationMessages.message,
        createdAt: annotationMessages.createdAt,
      })
      .from(annotationMessages)
      .leftJoin(userAccounts, eq(userAccounts.id, annotationMessages.userId))
      .where(eq(annotationMessages.annotationId, annotationId))
      .orderBy(annotationMessages.createdAt)

    const messages = allMessages.map(m => ({
      ...m,
      createdAt: m.createdAt.toISOString(),
      isEdited: m.id === messagesResult[0]?.id,
      editedAt: m.id === messagesResult[0]?.id ? new Date().toISOString() : null,
    }))

    return {
      id: annotation.id,
      galleryId: annotation.galleryId,
      fileId: annotation.fileId,
      initialUserId: annotation.userId,
      initialUserName: annotation.userName || '',
      initialDisplayName: annotation.userName || '',
      initialMessage: messagesResult[0]?.message || '',
      isEdited: true,
      editedAt: new Date().toISOString(),
      lastMessageAt: messages.length > 0
        ? messages[messages.length - 1]?.createdAt
        : annotation.createdAt.toISOString(),
      messageCount: messages.length,
      hasUnanswered: false,
      messages,
    }
  } catch (error: any) {
    if (error.statusCode) throw error
    throw createError({ statusCode: 500, statusMessage: error.message || 'Failed to edit annotation' })
  }
})
