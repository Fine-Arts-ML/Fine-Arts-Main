// GET /api/files/[fileId]/captions
// Returns the captions available for this file.
//
// Sources:
//   - gallery captions: links scoped to this file, either to a specific gallery image
//     (scope 'gallery') or at file level (scope 'file'). File-level captions — e.g. AI
//     generated defaults — are therefore visible to every gallery that contains the file.
//   - shop display names: pre-existing source, returned unchanged (see non-goals in
//     plans/caption-generator-pipeline-plan.md — these are NOT real captions).
//
// Each gallery caption carries `provenance` ('manual' | 'ai') and `scope` so the picker
// can label generated vs hand-written and default vs deliberately selected.

import { eq, desc, sql, and, isNull } from 'drizzle-orm'
import { defineEventHandler, getRouterParams } from 'h3'
import { db } from '~/lib/db'
import { galleryImages, galleries, galleryImageCaptions, captions } from '~/lib/gallery-schema'

export default defineEventHandler(async (event) => {
  const user = event.context.user
  if (!user) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  const { fileId } = getRouterParams(event)
  if (!fileId) {
    throw createError({ statusCode: 400, statusMessage: 'File ID is required' })
  }

  const fileIdStr = fileId // bre_display_name_index uses string file_id

  // Get shop display names for this file
  const shopDisplayNamesResult: any = await db.execute(
    sql`SELECT ddi.shop_id, dn.display_name, ddi.display_name_id
        FROM bre_display_name_index ddi
        JOIN bre_display_names dn ON ddi.display_name_id = dn.display_name_id
        WHERE ddi.file_id = ${fileIdStr}`
  )
  const shopDisplayNames: any[] = shopDisplayNamesResult?.rows || []

  // Group by shop
  const shopsByShop: Record<number, { shopId: number; shopName: string; captions: Array<{ captionId: number; caption: string; createdById: number; createdAt: string }> }> = {}
  
  for (const row of shopDisplayNames) {
    const shopId = parseInt(row.shop_id, 10)
    const displayName = row.display_name
    const displayNameId = parseInt(row.display_name_id, 10)
    
    if (!shopsByShop[shopId]) {
      // Get shop name first time we encounter this shop
      const shopResult: any[] = await db.execute(
        sql`SELECT shop_name FROM bre_shops WHERE shop_id = ${shopId} LIMIT 1`
      )
      const shopName = shopResult[0]?.shop_name || `Shop ${shopId}`
      shopsByShop[shopId] = { shopId, shopName, captions: [] }
    }
    
    shopsByShop[shopId].captions.push({
      captionId: -displayNameId, // Negative temp ID
      caption: displayName,
      createdById: 0,
      createdAt: new Date().toISOString(),
    })
  }

  const shops = Object.values(shopsByShop)

  const numericFileId = parseInt(fileId, 10)

  // Gallery-scoped captions: links whose gallery_image_id points at an image of this
  // file. Joins through galleryImages to recover the gallery context.
  const galleryScoped = await db.select({
    galleryId: galleries.id,
    galleryName: galleries.name,
    galleryImageId: galleryImages.id,
    captionId: captions.captionId,
    caption: captions.caption,
    provenance: captions.provenance,
    isMain: galleryImageCaptions.isMain,
    createdById: galleryImageCaptions.createdById,
    createdAt: galleryImageCaptions.createdAt,
  })
    .from(galleryImageCaptions)
    .innerJoin(galleryImages, eq(galleryImageCaptions.galleryImageId, galleryImages.id))
    .innerJoin(galleries, eq(galleryImages.galleryId, galleries.id))
    .innerJoin(captions, eq(galleryImageCaptions.captionId, captions.captionId))
    .where(eq(galleryImages.fileId, numericFileId))

  // File-level captions: links with gallery_image_id IS NULL (AI-generated defaults, or
  // captions applied before the file entered any gallery). Reported under a synthetic
  // gallery key of 0 so the existing grouped response shape is preserved.
  const fileLevel = await db.select({
    captionId: captions.captionId,
    caption: captions.caption,
    provenance: captions.provenance,
    isMain: galleryImageCaptions.isMain,
    createdById: galleryImageCaptions.createdById,
    createdAt: galleryImageCaptions.createdAt,
  })
    .from(galleryImageCaptions)
    .innerJoin(captions, eq(galleryImageCaptions.captionId, captions.captionId))
    .where(and(
      isNull(galleryImageCaptions.galleryImageId),
      eq(galleryImageCaptions.fileId, numericFileId)
    ))

  // Group by gallery
  const galleriesGrouped: Record<string, any[]> = {}
  for (const cap of galleryScoped) {
    const key = String(cap.galleryId)
    if (!galleriesGrouped[key]) {
      galleriesGrouped[key] = []
    }
    galleriesGrouped[key].push({
      captionId: cap.captionId,
      caption: cap.caption,
      provenance: cap.provenance,
      isMain: cap.isMain,
      scope: 'gallery' as const,
      galleryImageId: cap.galleryImageId,
      createdById: cap.createdById,
      createdAt: cap.createdAt,
    })
  }

  // File-level defaults surface under galleryId 0 / galleryName 'File defaults'
  if (fileLevel.length > 0) {
    const key = '0'
    if (!galleriesGrouped[key]) {
      galleriesGrouped[key] = []
    }
    for (const cap of fileLevel) {
      galleriesGrouped[key].push({
        captionId: cap.captionId,
        caption: cap.caption,
        provenance: cap.provenance,
        isMain: cap.isMain,
        scope: 'file' as const,
        galleryImageId: null,
        createdById: cap.createdById,
        createdAt: cap.createdAt,
      })
    }
  }

  return {
    galleries: Object.entries(galleriesGrouped).map(([galleryId, caps]) => ({
      galleryId: parseInt(galleryId),
      // File-level defaults have no gallery; label them clearly for the picker.
      galleryName: caps[0].galleryName || 'File defaults',
      galleryImageId: caps[0].galleryImageId,
      captions: caps.map(c => ({
        captionId: c.captionId,
        caption: c.caption,
        provenance: c.provenance,
        scope: c.scope,
        isMain: c.isMain,
        createdById: c.createdById,
        createdAt: c.createdAt instanceof Date
          ? c.createdAt.toISOString()
          : new Date(c.createdAt as any).toISOString(),
      })),
    })),
    shops,
  }
})
