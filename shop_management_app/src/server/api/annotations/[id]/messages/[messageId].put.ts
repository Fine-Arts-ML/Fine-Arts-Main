// Edit message (owner only, within 2 minutes — NO admin exception)
// Annotation threads may contain critical licensing discussions: nobody may
// edit a message that is not their own, admins included, and only within a
// short 2-minute grace window.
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

    // Resolved threads are frozen — no edits
    const parentAnnotation = await db
      .select({ isResolved: annotations.isResolved })
      .from(annotations)
      .where(eq(annotations.id, msg.annotationId))
      .limit(1)
    if (parentAnnotation[0]?.isResolved) {
      throw createError({ statusCode: 403, statusMessage: 'This thread is resolved and no longer accepts edits' })
    }

    // Check ownership — NO admin exception (licensing discussions must not be
    // alterable by anyone but the author)
    if (msg.userId !== user.id) {
      throw createError({ statusCode: 403, statusMessage: 'You can only edit your own messages' })
    }

    // Check 2-minute edit window
    const createdAt = new Date(msg.createdAt)
    const now = new Date()
    const minutesElapsed = (now.getTime() - createdAt.getTime()) / (1000 * 60)

    if (minutesElapsed > 2) {
      throw createError({ statusCode: 403, statusMessage: 'Messages can only be edited within 2 minutes of creation' })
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

    // Fetch user info so the response has the same shape as the POST messages
    // endpoint — clients replace the local message object with this response,
    // so missing userName/displayName would strip the author name from the
    // bubble (Vue prop warnings + blank avatar/name in the thread view).
    const userInfo = await db
      .select({
        userName: userAccounts.nextcloudUid,
        displayName: userAccounts.nextcloudUid,
      })
      .from(userAccounts)
      .where(eq(userAccounts.id, msg.userId))
      .limit(1)

    return {
      ...updated[0],
      userName: userInfo[0]?.userName || '',
      displayName: userInfo[0]?.displayName || '',
      isEdited: true,
      editedAt: new Date().toISOString(),
    }
  } catch (error: any) {
    if (error.statusCode) throw error
    throw createError({ statusCode: 500, statusMessage: error.message || 'Failed to edit message' })
  }
})
