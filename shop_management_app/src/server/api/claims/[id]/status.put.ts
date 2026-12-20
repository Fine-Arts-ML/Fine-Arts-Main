// Update claim status
import { db } from '~/lib/db'
import { claims } from '~/lib/annotations-schema'
import { galleries } from '~/lib/gallery-schema'
import { eq } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  try {
    const user = event.context.user
    if (!user) {
      throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
    }

    const claimId = parseInt(getRouterParam(event, 'id') || '0', 10)
    if (!claimId || isNaN(claimId)) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid claim ID' })
    }

    const body = await readBody(event)
    const { status } = body

    if (!status || !['pending', 'claimed', 'declined'].includes(status)) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid status. Must be pending, claimed, or declined' })
    }

    // Get the claim
    const existingClaim = await db
      .select()
      .from(claims)
      .where(eq(claims.id, claimId))
      .limit(1)

    if (!existingClaim[0]) {
      throw createError({ statusCode: 404, statusMessage: 'Claim not found' })
    }

    const claim = existingClaim[0]

    // Check permissions
    // Admin/user can update any claim in galleries they own
    // Guest/user can only update their own pending claims
    if (user.role === 'guest' && claim.userId !== user.id) {
      throw createError({ statusCode: 403, statusMessage: 'You can only update your own claims' })
    }

    if (user.role === 'guest' && claim.status !== 'pending') {
      throw createError({ statusCode: 403, statusMessage: 'You can only update pending claims' })
    }

    // Admin/user permission check
    if (user.role === 'user' || user.role === 'admin') {
      // Check if user owns the gallery
      const galleryResult = await db
        .select({ createdById: galleries.createdById })
        .from(galleries)
        .where(eq(galleries.id, claim.galleryId))
        .limit(1)

      if (!galleryResult[0] || (galleryResult[0].createdById !== user.id && user.role !== 'admin')) {
        throw createError({ statusCode: 403, statusMessage: 'You do not have permission to update this claim' })
      }
    }

    // Update claim status
    const updatedClaim = await db
      .update(claims)
      .set({
        status,
        resolvedBy: user.id,
        resolvedAt: status !== 'pending' ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(eq(claims.id, claimId))
      .returning({
        id: claims.id,
        galleryId: claims.galleryId,
        fileId: claims.fileId,
        userId: claims.userId,
        status: claims.status,
        createdAt: claims.createdAt,
        updatedAt: claims.updatedAt,
        resolvedBy: claims.resolvedBy,
        resolvedAt: claims.resolvedAt,
      })

    return updatedClaim[0]
  } catch (error: any) {
    if (error.statusCode) throw error
    throw createError({ statusCode: 500, statusMessage: error.message || 'Failed to update claim status' })
  }
})
