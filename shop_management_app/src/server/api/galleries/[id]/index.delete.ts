// Delete gallery (cascades to images and access)
//
// ADMIN AND USER, deliberately. Every other gallery operation is shared between
// the two roles — see server/utils/galleryOperator.ts — and a workspace where a
// colleague can add to a gallery but you alone can remove one is not a shared
// workspace. Deletion is irreversible, which is why the UI confirms it by name
// through ConfirmDialog rather than relying on this guard alone.
import { db } from '~/lib/db'
import { galleries } from '~/lib/gallery-schema'
import { eq } from 'drizzle-orm'
import { requireGalleryOperator } from '~/server/utils/galleryOperator'

export default defineEventHandler(async (event) => {
  try {
    // Check authentication
    const user = event.context.user
    if (!user) {
      throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
    }

    requireGalleryOperator(user as any)

    const id = getRouterParam(event, 'id')
    if (!id) {
      throw createError({ statusCode: 400, statusMessage: 'Gallery ID is required' })
    }

    const galleryId = parseInt(id, 10)

    // Check if gallery exists
    const galleryResult = await db.select()
      .from(galleries)
      .where(eq(galleries.id, galleryId))
      .limit(1)

    if (!galleryResult[0]) {
      throw createError({ statusCode: 404, statusMessage: 'Gallery not found' })
    }

    // Delete gallery (cascade will handle gallery_images and gallery_access)
    await db.delete(galleries)
      .where(eq(galleries.id, galleryId))

    return { success: true }
  } catch (error: any) {
    if (error.statusCode) throw error
    console.error('[delete-gallery] Error:', error)
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to delete gallery',
    })
  }
})
