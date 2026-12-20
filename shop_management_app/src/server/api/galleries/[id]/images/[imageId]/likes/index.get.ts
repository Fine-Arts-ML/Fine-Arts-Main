// Get all likes for a gallery image
import { db } from '~/lib/db'
import { likes } from '~/lib/annotations-schema'
import { galleryAccess } from '~/lib/gallery-schema'
import { userAccounts } from '~/lib/auth-schema'
import { eq, and } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  try {
    const user = event.context.user
    if (!user) {
      throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
    }

    const galleryId = parseInt(getRouterParam(event, 'id') || '0', 10)
    const imageId = parseInt(getRouterParam(event, 'imageId') || '0', 10)

    if (!galleryId || isNaN(galleryId) || !imageId || isNaN(imageId)) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid gallery or image ID' })
    }

    // Check user has access to this gallery
    const hasAccess = await checkGalleryAccess(event, galleryId, user)
    if (!hasAccess) {
      throw createError({ statusCode: 403, statusMessage: 'You do not have access to this gallery' })
    }

    // Get likes with user info
    const result = await db
      .select({
        id: likes.id,
        galleryId: likes.galleryId,
        fileId: likes.fileId,
        userId: likes.userId,
        userName: userAccounts.nextcloudUid,
        displayName: userAccounts.nextcloudUid,
        createdAt: likes.createdAt,
      })
      .from(likes)
      .leftJoin(userAccounts, eq(userAccounts.id, likes.userId))
      .where(and(
        eq(likes.galleryId, galleryId),
        eq(likes.fileId, BigInt(imageId))
      ))
      .orderBy(likes.createdAt)

    return result
  } catch (error: any) {
    if (error.statusCode) throw error
    throw createError({ statusCode: 500, statusMessage: error.message || 'Failed to fetch likes' })
  }
})

// Helper to check gallery access
async function checkGalleryAccess(event: any, galleryId: number, user: any): Promise<boolean> {
  if (user.role === 'admin' || user.role === 'user') {
    return true // Admin/user can see all galleries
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
