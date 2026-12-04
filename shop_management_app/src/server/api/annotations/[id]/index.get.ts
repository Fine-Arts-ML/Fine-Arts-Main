// Get a single annotation thread with its messages
import { db } from '~/lib/db'
import { annotations, annotationMessages } from '~/lib/annotations-schema'
import { userAccounts } from '~/lib/auth-schema'
import { eq, and, asc, inArray } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  try {
    const user = event.context.user as { id: number; role: string; allowedGalleryIds?: number[] } | null
    if (!user) {
      throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
    }

    const annotationId = parseInt(getRouterParam(event, 'id') || '0', 10)
    if (!annotationId || isNaN(annotationId)) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid annotation ID' })
    }

    // Get the annotation with user info
    const annotationRow = await db
      .select({
        id: annotations.id,
        galleryId: annotations.galleryId,
        fileId: annotations.fileId,
        userId: annotations.userId,
        userName: userAccounts.nextcloudUid,
        initialMessage: annotationMessages.message,
        isEdited: annotations.isEdited,
        editedAt: annotations.editedAt,
        createdAt: annotations.createdAt,
      })
      .from(annotations)
      .leftJoin(userAccounts, eq(userAccounts.id, annotations.userId))
      .leftJoin(annotationMessages, eq(annotationMessages.annotationId, annotations.id))
      .where(eq(annotations.id, annotationId))
      .limit(1)

    if (annotationRow.length === 0 || !annotationRow[0]) {
      throw createError({ statusCode: 404, statusMessage: 'Annotation not found' })
    }

    const annotation = annotationRow[0]

    // Get all messages for this thread
    const messages = await db
      .select({
        id: annotationMessages.id,
        annotationId: annotationMessages.annotationId,
        userId: annotationMessages.userId,
        userName: userAccounts.nextcloudUid,
        displayName: userAccounts.nextcloudUid,
        message: annotationMessages.message,
        createdAt: annotationMessages.createdAt,
        isEdited: annotations.isEdited,
        editedAt: annotations.editedAt,
      })
      .from(annotationMessages)
      .leftJoin(userAccounts, eq(userAccounts.id, annotationMessages.userId))
      .leftJoin(annotations, eq(annotations.id, annotationMessages.annotationId))
      .where(eq(annotationMessages.annotationId, annotationId))
      .orderBy(asc(annotationMessages.createdAt))

    const messageCount = messages.length
    const hasUnanswered = messages.some(m => m.userId !== annotation.userId)

    return {
      id: annotation.id,
      galleryId: annotation.galleryId,
      fileId: annotation.fileId,
      initialUserId: annotation.userId,
      initialUserName: annotation.userName || '',
      initialDisplayName: annotation.userName || '',
      initialMessage: annotation.initialMessage || '',
      isEdited: annotation.isEdited,
      editedAt: annotation.editedAt,
      createdAt: annotation.createdAt.toISOString(),
      lastMessageAt: messages.length > 0 
        ? messages[messages.length - 1].createdAt.toISOString() 
        : annotation.createdAt.toISOString(),
      messageCount,
      hasUnanswered,
      messages: messages.map(m => ({
        id: m.id,
        annotationId: m.annotationId,
        userId: m.userId,
        userName: m.userName || '',
        displayName: m.displayName || m.userName || '',
        message: m.message,
        createdAt: m.createdAt.toISOString(),
        isEdited: m.isEdited,
        editedAt: m.editedAt,
      })),
    }
  } catch (error: any) {
    if (error.statusCode) throw error
    console.error('[get-annotation-thread] Error:', error)
    throw createError({ statusCode: 500, statusMessage: error.message || 'Failed to fetch annotation thread' })
  }
})
