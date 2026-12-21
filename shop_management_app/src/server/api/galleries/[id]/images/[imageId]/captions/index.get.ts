// GET /api/galleries/[id]/images/[imageId]/captions
// Returns all captions linked to a specific gallery image (joins with global caption pool)

import { db } from '~/lib/db'
import { galleryImageCaptions, galleryImages, galleries, galleryAccess, captions } from '~/lib/gallery-schema'
import { eq, and, asc, or, isNull, sql } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  try {
    const user = event.context.user
    if (!user) {
      throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
    }

    const galleryId = parseInt(getRouterParam(event, 'id') || '0', 10)
    const imageId = parseInt(getRouterParam(event, 'imageId') || '0', 10)

    if (!galleryId || !imageId) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid gallery or image ID' })
    }

    // Check access for guests
    if (user.role === 'guest') {
      const accessCheck = await db.select()
        .from(galleryAccess)
        .where(and(
          eq(galleryAccess.galleryId, galleryId),
          eq(galleryAccess.guestUserId, user.id)
        ))
        .limit(1)
      
      if (!accessCheck[0]) {
        throw createError({ statusCode: 403, statusMessage: 'You do not have access to this gallery' })
      }
    }

    // Verify the image belongs to this gallery
    const imageCheck = await db.select()
      .from(galleryImages)
      .where(and(
        eq(galleryImages.id, imageId),
        eq(galleryImages.galleryId, galleryId)
      ))
      .limit(1)

    if (!imageCheck[0]) {
      throw createError({ statusCode: 404, statusMessage: 'Image not found in this gallery' })
    }

    // Dual-scope caption resolution for this gallery image:
    //   scope 'gallery' — links whose gallery_image_id = this image
    //   scope 'file'    — file-level links for the same file (gallery_image_id IS NULL)
    // Gallery-scoped rows rank first, then is_main, then caption_id, so index 0 is the
    // caption the UI should display (existing behaviour is preserved for existing rows).
    const imageCaptions = await db.select({
      id: galleryImageCaptions.id,
      captionId: captions.captionId,
      galleryImageId: galleryImageCaptions.galleryImageId,
      fileId: galleryImageCaptions.fileId,
      caption: captions.caption,
      provenance: captions.provenance,
      createdById: galleryImageCaptions.createdById,
      createdAt: galleryImageCaptions.createdAt,
      isMain: galleryImageCaptions.isMain,
      scope: sql<'gallery' | 'file'>`
        CASE WHEN ${galleryImageCaptions.galleryImageId} IS NULL THEN 'file' ELSE 'gallery' END
      `,
    })
      .from(galleryImageCaptions)
      .innerJoin(captions, eq(galleryImageCaptions.captionId, captions.captionId))
      .where(or(
        eq(galleryImageCaptions.galleryImageId, imageId),
        and(
          isNull(galleryImageCaptions.galleryImageId),
          eq(galleryImageCaptions.fileId, imageCheck[0].fileId)
        )
      ))
      .orderBy(
        // gallery-scoped before file-level
        sql`(${galleryImageCaptions.galleryImageId} IS NULL) ASC`,
        // main first within a scope
        sql`${galleryImageCaptions.isMain} DESC`,
        asc(captions.captionId)
      )

    return imageCaptions.map(c => ({
      id: c.id,
      captionId: c.captionId,
      galleryImageId: c.galleryImageId,
      fileId: c.fileId,
      caption: c.caption,
      provenance: c.provenance,
      createdById: c.createdById,
      createdAt: c.createdAt.toISOString(),
      isMain: c.isMain,
      scope: c.scope,
    }))
  } catch (error: any) {
    if (error.statusCode) throw error
    console.error('[get-image-captions] Error:', error)
    throw createError({ statusCode: 500, statusMessage: 'Failed to fetch captions' })
  }
})
