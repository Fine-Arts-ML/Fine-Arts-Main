// Get all images in a gallery (ordered)
import { db } from '~/lib/db'
import { galleryImages, galleryAccess, galleryImageCaptions, captions } from '~/lib/gallery-schema'
import { ocFilecache } from '~/lib/nextcloud-schema'
import { eq, and, asc, or, inArray, isNull } from 'drizzle-orm'
import { Pool } from 'pg'

export default defineEventHandler(async (event) => {
  try {
    // Check authentication
    const user = event.context.user
    if (!user) {
      throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
    }

    const galleryId = parseInt(getRouterParam(event, 'id') || '0', 10)
    if (!galleryId || isNaN(galleryId)) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid gallery ID' })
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

    // Get images with file info from oc_filecache
    const images = await db.select({
      id: galleryImages.id,
      galleryId: galleryImages.galleryId,
      fileId: galleryImages.fileId,
      displayOrder: galleryImages.displayOrder,
      addedById: galleryImages.addedById,
      addedAt: galleryImages.addedAt,
      fileName: ocFilecache.name,
      path: ocFilecache.path,
    }).from(galleryImages)
      .leftJoin(ocFilecache, eq(galleryImages.fileId, ocFilecache.fileid))
      .where(eq(galleryImages.galleryId, galleryId))
      .orderBy(asc(galleryImages.displayOrder))

    // Build result array - captions fetched separately
    const result = images.map(img => ({
      id: img.id,
      galleryId: img.galleryId,
      fileId: img.fileId,
      displayOrder: img.displayOrder,
      captions: [] as Array<{
        id: number
        captionId: number
        galleryImageId: number | null
        fileId: number | null
        caption: string
        provenance: string
        scope: 'gallery' | 'file'
        isMain: boolean
        createdById: number
        createdAt: string
      }>,
      addedById: img.addedById,
      addedAt: img.addedAt.toISOString(),
      fileName: img.fileName,
      path: img.path,
      description: null as string | null,
    }))

    // Fetch captions for every image in this gallery in ONE query, covering both scopes:
    //   scope 'gallery' — links scoped to a specific image of this gallery
    //   scope 'file'    — file-level links for the same file (gallery_image_id IS NULL)
    //
    // NOTE: the previous version selected `galleryImageCaptions.caption` and
    // `.updatedAt`, neither of which exists on the table — it would have thrown. The
    // caption text lives on the pool (`captions.caption`), joined in below.
    if (result.length > 0) {
      const galleryImageIds = result.map(img => img.id)
      const galleryFileIds = result.map(img => img.fileId)

      const allCaptions = await db.select({
        id: galleryImageCaptions.id,
        captionId: captions.captionId,
        linkGalleryImageId: galleryImageCaptions.galleryImageId,
        fileId: galleryImageCaptions.fileId,
        caption: captions.caption,
        provenance: captions.provenance,
        isMain: galleryImageCaptions.isMain,
        createdById: galleryImageCaptions.createdById,
        createdAt: galleryImageCaptions.createdAt,
      })
        .from(galleryImageCaptions)
        .innerJoin(captions, eq(galleryImageCaptions.captionId, captions.captionId))
        .where(or(
          inArray(galleryImageCaptions.galleryImageId, galleryImageIds),
          and(
            isNull(galleryImageCaptions.galleryImageId),
            inArray(galleryImageCaptions.fileId, galleryFileIds)
          )
        ))

      // Attach: gallery-scoped rows match their own image; file-level rows match any
      // image of the same file. Gallery rows are ordered first, then is_main.
      for (const img of result) {
        img.captions = allCaptions
          .filter(c =>
            c.linkGalleryImageId === img.id ||
            (c.linkGalleryImageId === null && c.fileId === img.fileId)
          )
          .sort((a, b) => {
            const aIsFile = a.linkGalleryImageId === null
            const bIsFile = b.linkGalleryImageId === null
            if (aIsFile !== bIsFile) return aIsFile ? 1 : -1   // gallery first
            if (a.isMain !== b.isMain) return a.isMain ? -1 : 1 // main first
            return a.captionId - b.captionId
          })
          .map(c => ({
            id: c.id,
            captionId: c.captionId,
            galleryImageId: c.linkGalleryImageId,
            fileId: c.fileId,
            caption: c.caption,
            provenance: c.provenance,
            scope: (c.linkGalleryImageId === null ? 'file' : 'gallery') as 'gallery' | 'file',
            isMain: c.isMain,
            createdById: c.createdById,
            createdAt: c.createdAt.toISOString(),
          }))
      }
    }

    // Hybrid approach: Fetch descriptions for all files in this gallery in a single query
    if (result.length > 0) {
      const dbHost = process.env.DB_HOST || 'localhost'
      const dbPort = Number(process.env.DB_PORT) || 5432
      const dbName = process.env.DB_NAME || 'nextpsql'
      const dbUser = process.env.DB_USER || 'nextuser'
      const dbPassword = process.env.DB_PASSWORD || ''

      const pool = new Pool({
        host: dbHost,
        port: dbPort,
        database: dbName,
        user: dbUser,
        password: dbPassword,
      })

      try {
        // Build parameter placeholder string: $1, $2, $3, ...
        const placeholders = result.map((_, i) => `$${i + 1}`).join(', ')
        
        // Fetch descriptions for all files in this gallery in one query
        const descResult = await pool.query(
          `SELECT d.file_id, d.description
           FROM bre_descriptions d
           WHERE d.file_id IN (${placeholders})
           ORDER BY d.file_id, d.pinned DESC, d.created_at DESC`,
          result.map(img => img.fileId.toString())
        )

        // Create a map of fileId -> description (only pinned first, then latest)
        const descriptionMap = new Map<string, string>()
        for (const row of descResult.rows) {
          const fileId = row.file_id
          if (!descriptionMap.has(fileId)) {
            descriptionMap.set(fileId, row.description)
          }
        }

        // Attach descriptions to result
        for (const img of result) {
          img.description = descriptionMap.get(img.fileId.toString()) || null
        }
      } catch (descError: any) {
        console.error('[get-gallery-images] Warning: Failed to fetch descriptions:', descError.message)
        // Continue without descriptions - non-critical
      } finally {
        await pool.end()
      }
    }

    return result
  } catch (error: any) {
    if (error.statusCode) throw error
    console.error('[get-gallery-images] Error:', error)
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to fetch gallery images',
    })
  }
})
