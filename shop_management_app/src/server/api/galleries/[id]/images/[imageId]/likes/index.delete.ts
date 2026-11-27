// Remove like for a gallery image
import { db } from '~/lib/db'
import { likes } from '~/lib/annotations-schema'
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

    const body = await readBody(event)
    const { fileId, likeId } = body || {}

    const targetFileId = fileId ? BigInt(fileId) : BigInt(imageId)

    // Check user has access to this gallery
    const hasAccess = await checkGalleryAccess(event, galleryId, user)
    if (!hasAccess) {
      throw createError({ statusCode: 403, statusMessage: 'You do not have access to this gallery' })
    }

    // Find and delete the like
    const existing = await db
      .select()
      .from(likes)
      .where(and(
        eq(likes.galleryId, galleryId),
        eq(likes.fileId, targetFileId),
        eq(likes.userId, user.id)
      ))
      .limit(1)

    if (existing.length === 0) {
      throw createError({ statusCode: 404, statusMessage: 'Like not found' })
    }

    await db
      .delete(likes)
      .where(eq(likes.id, existing[0].id))

    return { removed: true }
  } catch (error: any) {
    if (error.statusCode) throw error
    throw createError({ statusCode: 500, statusMessage: error.message || 'Failed to remove like' })
  }
})

// Helper to check gallery access
async function checkGalleryAccess(event: any, galleryId: number, user: any): Promise<boolean> {
  if (user.role === 'admin' || user.role === 'user') {
    return true
  }
  const allowedIds = user.allowedGalleryIds || []
  return allowedIds.includes(galleryId)
}
