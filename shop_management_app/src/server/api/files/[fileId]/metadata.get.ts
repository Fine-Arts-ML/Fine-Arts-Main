// GET /api/files/[fileId]/metadata
//
// READ-ONLY aggregate of everything that is junctioned to a single file:
//
//   caption      — the caption the gallery views would show for this file
//   tags         — Nextcloud system tags (oc_systemtag_object_mapping)
//   descriptions — bre_descriptions rows, pinned first
//
// WHY THIS ENDPOINT EXISTS
// The read-only detail modal on /files and /linked-files needs all three at once.
// They live in three different corners of the schema (the dual-scope caption
// junction, oc_systemtag_object_mapping and bre_descriptions), and the three
// existing per-file endpoints each answer a different question:
//
//   /api/settings/rag-index/file-tags          -> tags only, creates a pg.Pool per call
//   /api/settings/rag-index/file-descriptions  -> descriptions only, same pool problem
//   /api/files/[fileId]/captions               -> grouped for the caption PICKER
//                                                  (per gallery + shop display names),
//                                                  which is the wrong shape for a summary
//
// Rather than making the modal fire three requests against two of those, this
// returns one payload. It is strictly additive: none of the existing endpoints
// change, and nothing here writes.
//
// Uses the drizzle singleton (~/lib/db) — deliberately NOT `new Pool()`, per
// APP-DOCUMENTATION-AND-FINDINGS.md §8.3.

import { and, eq, isNull, or, sql } from 'drizzle-orm'
import { db } from '~/lib/db'
import {
  captions as captionsPool,
  galleryImageCaptions,
  galleryImages,
} from '~/lib/gallery-schema'
import {
  breDescriptions,
  ocFilecache,
  ocSystemtag,
  ocSystemtagObjectMapping,
} from '~/lib/nextcloud-schema'
import { displayName, displayNameMatrix, shops } from '~/lib/schema'

export interface FileMetadataTag {
  id: number
  name: string
}

export interface FileMetadataCaption {
  captionId: number
  caption: string
  /** Who authored the text: 'manual' | 'ai' (bre_captions.provenance) */
  provenance: 'manual' | 'ai'
  /** Which scope the link uses: 'gallery' | 'file' (derived from gallery_image_id) */
  scope: 'gallery' | 'file'
  isMain: boolean
}

export interface FileMetadataDescription {
  id: number
  description: string
  pinned: boolean
  createdAt: string | null
}

export interface FileMetadataResponse {
  fileId: string
  fileName: string
  /** Shop display names. NOT captions — kept apart on purpose (see caption-generator-pipeline-plan.md). */
  displayNames: Array<{ displayName: string; shopName: string }>
  caption: FileMetadataCaption | null
  /** Every caption linked to the file, main first. */
  captions: FileMetadataCaption[]
  tags: FileMetadataTag[]
  descriptions: FileMetadataDescription[]
}

export default defineEventHandler(async (event) => {
  const user = (event as any).context?.user
  if (!user) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  const rawFileId = getRouterParam(event, 'fileId')
  if (!rawFileId) {
    throw createError({ statusCode: 400, statusMessage: 'File ID is required' })
  }

  const fileIdStr = String(rawFileId).trim()
  if (!/^\d+$/.test(fileIdStr)) {
    throw createError({ statusCode: 400, statusMessage: 'File ID must be numeric' })
  }
  const fileIdNum = Number(fileIdStr)

  try {
    // 1. Filename from oc_filecache, the authoritative source. (This endpoint
    //    already read oc_filecache; the file-browser endpoints it used to differ
    //    from were repointed at 2026-12-22 — see
    //    plans/replace-advance-index-with-oc-filecache.md.)
    const fileRows = await db
      .select({ name: ocFilecache.name })
      .from(ocFilecache)
      .where(eq(ocFilecache.fileid, fileIdNum))
      .limit(1)

    const fileName = fileRows[0]?.name || 'Unknown'

    // 2. Tags. objectid is a varchar holding the numeric file id, so the
    //    comparison is text-to-text — never cast one side to bigint.
    const tagRows = await db
      .select({
        id: ocSystemtag.id,
        name: ocSystemtag.name,
      })
      .from(ocSystemtagObjectMapping)
      .innerJoin(ocSystemtag, eq(ocSystemtagObjectMapping.systemtagid, ocSystemtag.id))
      .where(eq(ocSystemtagObjectMapping.objectid, fileIdStr))
      .orderBy(sql`${ocSystemtag.name} ASC`)

    // 3. Captions — both scopes of the dual-scope junction.
    //    - gallery_image_id set   -> link to a specific image of this file
    //    - gallery_image_id NULL  -> file-level default (works before any gallery exists)
    const captionRows = await db
      .select({
        captionId: captionsPool.captionId,
        caption: captionsPool.caption,
        provenance: captionsPool.provenance,
        galleryImageId: galleryImageCaptions.galleryImageId,
        isMain: galleryImageCaptions.isMain,
      })
      .from(galleryImageCaptions)
      .innerJoin(captionsPool, eq(galleryImageCaptions.captionId, captionsPool.captionId))
      // LEFT JOIN is deliberate: file-level links have gallery_image_id IS NULL, so an
      // INNER JOIN would silently drop exactly the rows this endpoint must not lose.
      .leftJoin(
        galleryImages,
        eq(galleryImageCaptions.galleryImageId, galleryImages.id)
      )
      .where(
        and(
          eq(galleryImageCaptions.fileId, fileIdNum),
          or(
            isNull(galleryImageCaptions.galleryImageId),
            eq(galleryImages.fileId, fileIdNum)
          )
        )
      )

    const mapped: FileMetadataCaption[] = captionRows.map(row => ({
      captionId: row.captionId,
      caption: row.caption,
      provenance: (row.provenance === 'ai' ? 'ai' : 'manual') as 'ai' | 'manual',
      scope: (row.galleryImageId === null ? 'file' : 'gallery') as 'gallery' | 'file',
      isMain: row.isMain,
    }))

    // Main caption first, then file-level defaults, then alphabetical. This mirrors
    // getImageMainCaption() in galleries.vue / gallery/[id].vue so the summary shown
    // here is the same caption the gallery views show.
    const captions = [...mapped].sort((a, b) => {
      if (a.isMain !== b.isMain) return a.isMain ? -1 : 1
      if (a.scope !== b.scope) return a.scope === 'file' ? 1 : -1
      return a.caption.localeCompare(b.caption)
    })

    // 4. Descriptions — pinned first (bre_descriptions allows max 3 per file,
    //    with exactly one pin), then newest first.
    const descriptionRows = await db
      .select({
        id: breDescriptions.id,
        description: breDescriptions.description,
        pinned: breDescriptions.pinned,
        createdAt: breDescriptions.createdAt,
      })
      .from(breDescriptions)
      .where(eq(breDescriptions.fileId, fileIdStr))
      .orderBy(sql`${breDescriptions.pinned} DESC, ${breDescriptions.createdAt} DESC`)

    const descriptions: FileMetadataDescription[] = descriptionRows.map(row => ({
      id: row.id,
      description: row.description,
      pinned: row.pinned,
      createdAt: row.createdAt ? row.createdAt.toISOString() : null,
    }))

    // 5. Shop display names — surfaced separately from captions on purpose: a shop
    //    display name may be an ID number or a shop-themed label, never a caption.
    const nameRows = await db
      .select({
        displayName: displayName.displayName,
        shopName: shops.shopName,
      })
      .from(displayNameMatrix)
      .innerJoin(displayName, eq(displayNameMatrix.displayNameId, displayName.displayNameId))
      .innerJoin(shops, eq(displayNameMatrix.shopId, shops.shopId))
      .where(eq(displayNameMatrix.fileId, fileIdStr))
      .orderBy(sql`${shops.shopName} ASC`)

    const seen = new Set<string>()
    const displayNames = nameRows
      .filter(row => {
        const key = `${row.shopName}::${row.displayName}`
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
      .map(row => ({ displayName: row.displayName, shopName: row.shopName || 'Unknown shop' }))

    return {
      fileId: fileIdStr,
      fileName,
      displayNames,
      caption: captions[0] || null,
      captions,
      tags: tagRows.map(t => ({ id: Number(t.id), name: t.name })),
      descriptions,
    }
  } catch (error: any) {
    console.error('[file-metadata] Error:', error)
    throw createError({
      statusCode: 500,
      statusMessage: `Failed to fetch file metadata: ${error.message}`,
    })
  }
})