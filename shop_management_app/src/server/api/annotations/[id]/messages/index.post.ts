// Add message to an annotation thread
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
    
    // DIAGNOSTIC LOG: Log user and annotation context for debugging
    console.log('[add-message] DIAGNOSTIC user:', { id: user.id, role: user.role, allowedGalleryIds: user.allowedGalleryIds })
    console.log('[add-message] DIAGNOSTIC annotation:', { id: annotation.id, galleryId: annotation.galleryId, companyId: annotation.companyId, userId: annotation.userId })
    
    // Check user has access to this gallery
    const hasAccess = await checkGalleryAccess(event, annotation.galleryId, user)
    console.log('[add-message] DIAGNOSTIC hasAccess:', hasAccess)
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

    return {
      ...newMessage[0],
      userName: userInfo[0]?.userName || '',
      displayName: userInfo[0]?.displayName || '',
      isEdited: false,
      editedAt: null,
    }
  } catch (error: any) {
    if (error.statusCode) throw error
    throw createError({ statusCode: 500, statusMessage: error.message || 'Failed to add message' })
  }
})

// Helper to check gallery access
async function checkGalleryAccess(event: any, galleryId: number, user: any): Promise<boolean> {
	if (user.role === 'admin' || user.role === 'user') {
		return true
	}
	// DIAGNOSTIC: Log the gallery access check for guests
	console.log('[checkGalleryAccess] guest user:', { userId: user.id, galleryId, allowedGalleryIds: user.allowedGalleryIds })
	const allowedIds = user.allowedGalleryIds || []
	const result = allowedIds.includes(galleryId)
	console.log('[checkGalleryAccess] result via allowedGalleryIds:', result)
	return result
}
