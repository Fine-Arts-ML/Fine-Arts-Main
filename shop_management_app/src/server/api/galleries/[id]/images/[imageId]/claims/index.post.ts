// Create a claim for a gallery image
import { db } from '~/lib/db'
import { claims } from '~/lib/annotations-schema'
import { galleryAccess } from '~/lib/gallery-schema'
import { userAccounts } from '~/lib/auth-schema'
import { eq, and } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  try {
    console.log('[CLAIMS API] Event context user:', event.context.user)
    const user = event.context.user
    if (!user) {
      console.log('[CLAIMS API] No user in context - returning 401')
      throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
    }
    console.log('[CLAIMS API] User authenticated:', user.id, user.role)

    const galleryId = parseInt(getRouterParam(event, 'id') || '0', 10)
    const imageId = parseInt(getRouterParam(event, 'imageId') || '0', 10)

    if (!galleryId || isNaN(galleryId) || !imageId || isNaN(imageId)) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid gallery or image ID' })
    }

    const body = await readBody(event)
    const { fileId } = body || {}

    const targetFileId = fileId ? BigInt(fileId) : BigInt(imageId)
    if (!targetFileId) {
      throw createError({ statusCode: 400, statusMessage: 'fileId is required' })
    }

    // Check user has access to this gallery
    const hasAccess = await checkGalleryAccess(event, galleryId, user)
    if (!hasAccess) {
      throw createError({ statusCode: 403, statusMessage: 'You do not have access to this gallery' })
    }

    // Check if user already has an active claim (pending or claimed)
    const existing = await db
      .select()
      .from(claims)
      .where(and(
        eq(claims.galleryId, galleryId),
        eq(claims.fileId, targetFileId),
        eq(claims.userId, user.id),
        eq(claims.status, 'pending')
      ))
      .limit(1)

    if (existing.length > 0) {
      throw createError({ statusCode: 409, statusMessage: 'You already have a pending claim for this image' })
    }

    // Check for declined claim - allow re-claim
    const declined = await db
      .select()
      .from(claims)
      .where(and(
        eq(claims.galleryId, galleryId),
        eq(claims.fileId, targetFileId),
        eq(claims.userId, user.id),
        eq(claims.status, 'declined')
      ))
      .limit(1)

    if (declined.length > 0) {
      // Delete the declined claim and create new one
      await db.delete(claims).where(eq(claims.id, declined[0].id))
    }

    // Create new claim
    const newClaim = await db
      .insert(claims)
      .values({
        galleryId,
        fileId: targetFileId,
        userId: user.id,
        status: 'pending',
      })
      .returning({
        id: claims.id,
        galleryId: claims.galleryId,
        fileId: claims.fileId,
        userId: claims.userId,
        status: claims.status,
        createdAt: claims.createdAt,
        updatedAt: claims.updatedAt,
      })

    return newClaim[0]
  } catch (error: any) {
    if (error.statusCode) throw error
    throw createError({ statusCode: 500, statusMessage: error.message || 'Failed to create claim' })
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
