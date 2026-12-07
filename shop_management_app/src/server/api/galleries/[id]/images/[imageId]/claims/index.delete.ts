// Revoke (delete) a claim for a gallery image
// Guests may revoke their OWN claim only if it is still 'pending'.
// Admins/users may revoke any claim.
import { db } from '~/lib/db'
import { claims } from '~/lib/annotations-schema'
import { galleryAccess } from '~/lib/gallery-schema'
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

    // Optional body: { fileId } — if omitted, falls back to the imageId route param
    let targetFileId = imageId
    try {
      const body = await readBody(event)
      const { fileId } = body || {}
      if (fileId) targetFileId = Number(fileId)
    } catch {
      // No body sent — that's fine, fall back to route param
    }

    // Check user has access to this gallery
    const hasAccess = await checkGalleryAccess(event, galleryId, user)
    if (!hasAccess) {
      throw createError({ statusCode: 403, statusMessage: 'You do not have access to this gallery' })
    }

    // Find the claim to revoke (must belong to this user, unless admin/user)
    const conditions = [
      eq(claims.galleryId, galleryId),
      eq(claims.fileId, targetFileId),
    ]
    if (user.role !== 'admin' && user.role !== 'user') {
      // Guests can only revoke their own claims
      conditions.push(eq(claims.userId, user.id))
    }

    const existing = await db
      .select()
      .from(claims)
      .where(and(...conditions))
      .limit(1)

    const claim = existing[0]

    if (!claim) {
      throw createError({ statusCode: 404, statusMessage: 'No claim found to revoke' })
    }

    // Guests may only revoke a claim that is still pending;
    // 'claimed' (settled) claims must go through the admin workflow.
    if (user.role !== 'admin' && user.role !== 'user' && claim.status !== 'pending') {
      throw createError({
        statusCode: 403,
        statusMessage: 'Only pending claims can be revoked. Contact an administrator for settled claims.',
      })
    }

    // Delete the claim
    await db.delete(claims).where(eq(claims.id, claim.id))

    return { revoked: true, claimId: claim.id }
  } catch (error: any) {
    if (error.statusCode) throw error
    throw createError({ statusCode: 500, statusMessage: error.message || 'Failed to revoke claim' })
  }
})

// Helper to check gallery access
async function checkGalleryAccess(_event: any, galleryId: number, user: any): Promise<boolean> {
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