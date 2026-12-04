// Create new annotation thread on a gallery image
// Company-scoped: automatically assigns company_id from requesting user
import { db } from '~/lib/db'
import { annotations, annotationMessages } from '~/lib/annotations-schema'
import { galleryAccess } from '~/lib/gallery-schema'
import { userAccounts, userCompanies } from '~/lib/auth-schema'
import { eq, and, or, isNotNull } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  try {
    const user = event.context.user as { id: number; role: string; allowedGalleryIds?: number[] }
    if (!user) {
      throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
    }

    const galleryId = parseInt(getRouterParam(event, 'id') || '0', 10)
    const imageId = parseInt(getRouterParam(event, 'imageId') || '0', 10)

    if (!galleryId || isNaN(galleryId) || !imageId || isNaN(imageId)) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid gallery or image ID' })
    }

    const body = await readBody(event)
    const { message } = body

    if (!message || typeof message !== 'string' || message.trim().length === 0) {
      throw createError({ statusCode: 400, statusMessage: 'Message is required' })
    }

    const targetFileId = BigInt(imageId)

    // Check user has access to this gallery
    const hasAccess = await checkGalleryAccess(event, galleryId, user)
    if (!hasAccess) {
      throw createError({ statusCode: 403, statusMessage: 'You do not have access to this gallery' })
    }

    // Resolve company_id for the annotation
    let companyId: number | null = null
    if (user.role === 'guest') {
      // Get guest's assigned company IDs
      const companyRows = await db
        .select({ companyId: userCompanies.companyId })
        .from(userCompanies)
        .where(eq(userCompanies.userId, user.id))

      if (companyRows.length === 0) {
        throw createError({ statusCode: 403, statusMessage: 'No company assigned. Contact administrator.' })
      }

      // Use the guest's first assigned company
      companyId = companyRows[0].companyId
    }
    // Admins/users: companyId stays null (global/public thread)

    // Create annotation thread with company_id
    // fileId needs to be number for Drizzle (bigint mode handles conversion)
    const newAnnotation = await db
      .insert(annotations)
      .values({
        galleryId,
        fileId: Number(targetFileId),
        userId: user.id,
        companyId,
      })
      .returning({
        id: annotations.id,
        galleryId: annotations.galleryId,
        fileId: annotations.fileId,
        userId: annotations.userId,
      })

    const annotation = newAnnotation[0]

    // Create initial message
    await db.insert(annotationMessages).values({
      annotationId: annotation.id,
      userId: user.id,
      message,
    })

    // Fetch the created thread with messages
    const threadResult = await db
      .select({
        id: annotations.id,
        galleryId: annotations.galleryId,
        fileId: annotations.fileId,
        userId: annotations.userId,
        userName: userAccounts.nextcloudUid,
        displayName: userAccounts.nextcloudUid,
        isEdited: annotations.isEdited,
        createdAt: annotations.createdAt,
      })
      .from(annotations)
      .leftJoin(userAccounts, eq(userAccounts.id, annotations.userId))
      .where(eq(annotations.id, annotation.id))
      .limit(1)

    const thread = threadResult[0]

    const messages = await db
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
      .where(eq(annotationMessages.annotationId, annotation.id))
      .orderBy(annotationMessages.createdAt)

    return {
      id: thread.id,
      galleryId: thread.galleryId,
      fileId: thread.fileId,
      initialUserId: thread.userId,
      initialUserName: thread.userName || '',
      initialDisplayName: thread.displayName || '',
      initialMessage: messages[0]?.message || message,
      isEdited: false,
      lastMessageAt: messages[0]?.createdAt || new Date(),
      messageCount: messages.length,
      hasUnanswered: false,
      messages: messages.map(m => ({
        id: m.id,
        annotationId: m.annotationId,
        userId: m.userId,
        userName: m.userName || '',
        displayName: m.displayName || '',
        message: m.message,
        createdAt: m.createdAt,
        isEdited: false,
        editedAt: null,
      })),
    }
  } catch (error: any) {
    if (error.statusCode) throw error
    throw createError({ statusCode: 500, statusMessage: error.message || 'Failed to create annotation' })
  }
})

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
