// Get all claims for a gallery image
import { db } from '~/lib/db'
import { claims } from '~/lib/annotations-schema'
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

    // Get claims with user info
    const result = await db
      .select({
        id: claims.id,
        galleryId: claims.galleryId,
        fileId: claims.fileId,
        userId: claims.userId,
        userName: userAccounts.nextcloudUid,
        displayName: userAccounts.nextcloudUid,
        status: claims.status,
        createdAt: claims.createdAt,
        updatedAt: claims.updatedAt,
        resolvedBy: claims.resolvedBy,
        resolvedAt: claims.resolvedAt,
      })
      .from(claims)
      .leftJoin(userAccounts, eq(userAccounts.id, claims.userId))
      .where(and(
        eq(claims.galleryId, galleryId),
        eq(claims.fileId, BigInt(imageId))
      ))
      .orderBy(claims.createdAt)

    return result
  } catch (error: any) {
    if (error.statusCode) throw error
    throw createError({ statusCode: 500, statusMessage: error.message || 'Failed to fetch claims' })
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
