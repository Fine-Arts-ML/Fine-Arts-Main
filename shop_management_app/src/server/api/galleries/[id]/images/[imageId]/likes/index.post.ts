// Toggle like for a gallery image
import { db } from '~/lib/db'
import { likes } from '~/lib/annotations-schema'
import { galleryAccess } from '~/lib/gallery-schema'
import { userAccounts } from '~/lib/auth-schema'
import { eq, and } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  try {
    console.log('[LIKES API] Event context user:', event.context.user)
    const user = event.context.user
    if (!user) {
      console.log('[LIKES API] No user in context - returning 401')
      throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
    }
    console.log('[LIKES API] User authenticated:', user.id, user.role)

    const galleryId = parseInt(getRouterParam(event, 'id') || '0', 10)
    const imageId = parseInt(getRouterParam(event, 'imageId') || '0', 10)

    if (!galleryId || isNaN(galleryId) || !imageId || isNaN(imageId)) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid gallery or image ID' })
    }

    const body = await readBody(event)
    const { fileId } = body || {}

    const targetFileId = fileId || BigInt(imageId)
    if (!targetFileId) {
      throw createError({ statusCode: 400, statusMessage: 'fileId is required' })
    }

    // Check user has access to this gallery
    const hasAccess = await checkGalleryAccess(event, galleryId, user)
    if (!hasAccess) {
      throw createError({ statusCode: 403, statusMessage: 'You do not have access to this gallery' })
    }

    // Check if user already liked this image
    const existing = await db
      .select()
      .from(likes)
      .where(and(
        eq(likes.galleryId, galleryId),
        eq(likes.fileId, targetFileId),
        eq(likes.userId, user.id)
      ))
      .limit(1)

    if (existing.length > 0) {
      // Remove like (toggle behavior)
      await db
        .delete(likes)
        .where(and(
          eq(likes.id, existing[0].id)
        ))
      return { liked: false }
    }

    // Add new like
    const newLike = await db
      .insert(likes)
      .values({
        galleryId,
        fileId: targetFileId,
        userId: user.id,
      })
      .returning({
        id: likes.id,
        galleryId: likes.galleryId,
        fileId: likes.fileId,
        userId: likes.userId,
        createdAt: likes.createdAt,
      })

    return { liked: true, ...newLike[0] }
  } catch (error: any) {
    if (error.statusCode) throw error
    throw createError({ statusCode: 500, statusMessage: error.message || 'Failed to toggle like' })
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
