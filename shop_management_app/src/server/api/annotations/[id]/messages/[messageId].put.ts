// Edit message (owner only, within 12 hours)
import { db } from '~/lib/db'
import { annotations, annotationMessages } from '~/lib/annotations-schema'
import { eq } from 'drizzle-orm'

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

    const body = await readBody(event)
    const { message } = body

    if (!message || typeof message !== 'string' || message.trim().length === 0) {
      throw createError({ statusCode: 400, statusMessage: 'Message is required' })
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
      .where(eq(annotationMessages.id, messageId))
      .limit(1)

    if (!messageResult[0]) {
      throw createError({ statusCode: 404, statusMessage: 'Message not found' })
    }

    const msg = messageResult[0]

    // Check ownership
    if (msg.userId !== user.id && user.role !== 'admin') {
      throw createError({ statusCode: 403, statusMessage: 'You can only edit your own messages' })
    }

    // Check 12-hour edit window
    const createdAt = new Date(msg.createdAt)
    const now = new Date()
    const hoursElapsed = (now.getTime() - createdAt.getTime()) / (1000 * 60 * 60)

    if (hoursElapsed > 12) {
      throw createError({ statusCode: 403, statusMessage: 'Messages can only be edited within 12 hours of creation' })
    }

    // Update the message
    const updated = await db
      .update(annotationMessages)
      .set({ message, updatedAt: new Date() })
      .where(eq(annotationMessages.id, messageId))
      .returning({
        id: annotationMessages.id,
        annotationId: annotationMessages.annotationId,
        userId: annotationMessages.userId,
        message: annotationMessages.message,
        createdAt: annotationMessages.createdAt,
        updatedAt: annotationMessages.updatedAt,
      })

    // Mark the parent annotation as edited
    await db
      .update(annotations)
      .set({ isEdited: true, editedAt: new Date() })
      .where(eq(annotations.id, msg.annotationId))

    return {
      ...updated[0],
      isEdited: true,
      editedAt: new Date().toISOString(),
    }
  } catch (error: any) {
    if (error.statusCode) throw error
    throw createError({ statusCode: 500, statusMessage: error.message || 'Failed to edit message' })
  }
})
