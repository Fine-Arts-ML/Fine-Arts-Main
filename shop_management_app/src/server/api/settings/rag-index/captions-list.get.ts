/**
 * Captions List API
 * Returns a paginated list of production captions (global pool) with file info.
 * Used by the Captions tab in the sync page.
 *
 * Unlike descriptions, captions have no `pinned` flag. Instead each entry reports
 * `usageCount` (how many gallery images / files reference it) and whether the
 * caption is AI-generated (`provenance`) or hand-written.
 *
 * Uses the drizzle singleton rather than a per-request `new Pool()`.
 */

import { sql, inArray } from 'drizzle-orm'
import { db } from '~/lib/db'
import { captions as captionsPool, galleryImageCaptions } from '~/lib/gallery-schema'
import { ocFilecache } from '~/lib/nextcloud-schema'
import { loadConfiguredFolderPrefixes } from '~/server/utils/indexFolderScope'

interface CaptionEntry {
  captionId: number
  caption: string
  provenance: 'manual' | 'ai'
  createdAt: string
  /** How many caption links (gallery-scoped or file-level) reference this caption */
  usageCount: number
  /**
   * Primary key of the SPECIFIC link row (bre_gallery_image_captions.id).
   *
   * Required for safe deletion: `captionId` alone identifies the caption TEXT, which
   * may be shared by many links. Deleting by captionId would sever every connection
   * at once, so the unlink endpoint targets this id instead.
   */
  linkId: number
  /**
   * Scope of this link: 'file' when it is a file-level default
   * (gallery_image_id IS NULL), 'gallery' when attached to a gallery image.
   */
  scope: 'file' | 'gallery'
  galleryImageId: number | null
}

interface CaptionItem {
  file_id: string
  file_name: string
  preview_url: string
  captions: CaptionEntry[]
}

export default defineEventHandler(async (event) => {
  const user = (event as any).context?.user
  if (!user) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  const query = getQuery(event)
  const search = (query.search as string) || ''
  const filter = (query.filter as string) || 'all'      // all | has | none | manual | ai
  const limit = Math.min(parseInt(query.limit as string) || 50, 200)
  const offset = parseInt(query.offset as string) || 0

  try {
    // Build the WHERE clause for the per-file filter.
    // Base set = files that have at least one caption link (gallery or file level).
    const conditions = [] as any[]

    // Base predicate: only real image files. Without this the 'none' filter would
    // return every non-image row in oc_filecache (documents, folders, .DS_Store, ...),
    // which is useless for the hand-fill workflow.
    //
    // NOTE: bre_gallery_image_captions.file_id is bigint and oc_filecache.fileid is
    // bigint, so these join/compare directly. Do NOT cast one side to ::text — that
    // raises "operator does not exist: bigint = text".
    const IMAGE_FILE_SCOPE = sql`
      fc.name NOT LIKE '.%'
      AND fc.mimetype IN (SELECT id FROM oc_mimetypes WHERE mimetype LIKE 'image/%')
      AND fc.path NOT LIKE 'files_versions/%'
      AND fc.path NOT LIKE 'files_trashbin/%'
    `

    conditions.push(IMAGE_FILE_SCOPE)

    /**
     * RESTRICT TO THE ADMIN-CONFIGURED FOLDERS (App Settings -> Browse).
     *
     * Without this the tab listed every image in the whole Nextcloud instance,
     * including the user avatars in appdata_<instance>/avatar/... — those are real
     * image rows, so they sorted into the grid as "avatar.png", "avatar-dark.512.png"
     * etc. and looked like corrupted data.
     *
     * Fails open (no path restriction) when nothing is configured, matching
     * files-with-tags so an unconfigured instance still works.
     */
    const configuredPrefixes = await loadConfiguredFolderPrefixes()
    if (configuredPrefixes.length > 0) {
      conditions.push(sql`(${sql.join(
        configuredPrefixes.map(p => sql`fc.path LIKE ${p + '/%'}`),
        sql` OR `,
      )})`)
    }
    if (search) {
      conditions.push(sql`(
        fc.name ILIKE ${'%' + search + '%'}
        OR EXISTS (
          SELECT 1
          FROM bre_gallery_image_captions j2
          JOIN bre_captions c2 ON c2.caption_id = j2.caption_id
          WHERE j2.file_id = fc.fileid AND c2.caption ILIKE ${'%' + search + '%'}
        )
      )`)
    }

    if (filter === 'manual') {
      conditions.push(sql`EXISTS (
        SELECT 1 FROM bre_gallery_image_captions j3
        JOIN bre_captions c3 ON c3.caption_id = j3.caption_id
        WHERE j3.file_id = fc.fileid AND c3.provenance = 'manual'
      )`)
    } else if (filter === 'ai') {
      conditions.push(sql`EXISTS (
        SELECT 1 FROM bre_gallery_image_captions j4
        JOIN bre_captions c4 ON c4.caption_id = j4.caption_id
        WHERE j4.file_id = fc.fileid AND c4.provenance = 'ai'
      )`)
    } else if (filter === 'has') {
      // 'has' = every file with at least one caption (any provenance)
      conditions.push(sql`EXISTS (
        SELECT 1 FROM bre_gallery_image_captions j5 WHERE j5.file_id = fc.fileid
      )`)
    } else if (filter === 'none') {
      conditions.push(sql`NOT EXISTS (
        SELECT 1 FROM bre_gallery_image_captions j6 WHERE j6.file_id = fc.fileid
      )`)
    } else if (filter === 'all') {
      // Explicit "All Files" option: every picture, captioned or not.
      // No extra predicate — the image scope already applies.
    }

    const whereClause = conditions.length > 0
      ? sql.join(conditions, sql` AND `)
      : sql.raw('TRUE')

    // Total count of distinct files matching the filter
    const countResult = await db.execute(sql`
      SELECT COUNT(DISTINCT fc.fileid)::int AS count
      FROM oc_filecache fc
      WHERE ${whereClause}
    `)
    // (scope is part of whereClause, so the count and the page agree by construction)
    const total = parseInt((countResult as any).rows?.[0]?.count ?? '0')

    // Paginated files with their captions aggregated into an array
    const pageResult = await db.execute(sql`
      SELECT
        fc.fileid::text AS file_id,
        fc.name AS file_name,
        COALESCE(
          json_agg(
            json_build_object(
              'captionId', c.caption_id,
              'caption', c.caption,
              'provenance', c.provenance,
              'createdAt', TO_CHAR(c.created_at, 'YYYY-MM-DD"T"HH24:MI:SS'),
              -- linkId scopes a delete to THIS link only; without it the UI could
              -- only address the shared caption text, not one connection.
              'linkId', j.id,
              'scope', CASE WHEN j.gallery_image_id IS NULL THEN 'file' ELSE 'gallery' END,
              'galleryImageId', j.gallery_image_id
            ) ORDER BY c.provenance ASC, c.caption_id ASC
          ) FILTER (WHERE c.caption_id IS NOT NULL),
          '[]'
        ) AS captions
      FROM oc_filecache fc
      LEFT JOIN bre_gallery_image_captions j ON j.file_id = fc.fileid
      LEFT JOIN bre_captions c ON c.caption_id = j.caption_id
      WHERE ${whereClause}
      GROUP BY fc.fileid, fc.name
      ORDER BY fc.name
      LIMIT ${limit} OFFSET ${offset}
    `)

    const rows: any[] = (pageResult as any).rows || []

    // Attach usage counts (how many distinct links reference each caption) in one
    // extra query rather than per-row.
    const allCaptionIds: number[] = []
    for (const row of rows) {
      for (const c of (row.captions || [])) allCaptionIds.push(Number(c.captionId))
    }

    const usageMap = new Map<number, number>()
    if (allCaptionIds.length > 0) {
      const uniqueIds = Array.from(new Set(allCaptionIds))
      const usageRows = await db
        .select({
          captionId: galleryImageCaptions.captionId,
          count: sql<number>`COUNT(*)::int`,
        })
        .from(galleryImageCaptions)
        .where(inArray(galleryImageCaptions.captionId, uniqueIds))
        .groupBy(galleryImageCaptions.captionId)

      for (const u of usageRows) usageMap.set(Number(u.captionId), Number(u.count))
    }

    const captions: CaptionItem[] = rows.map(row => ({
      file_id: row.file_id,
      file_name: row.file_name || 'Unknown',
      preview_url: '', // Set by the frontend using the preview proxy
      captions: (row.captions || []).map((c: any) => ({
        captionId: Number(c.captionId),
        caption: c.caption,
        provenance: c.provenance,
        createdAt: c.createdAt,
        // usage is appended below via a cast to keep the interface tidy
        usageCount: usageMap.get(Number(c.captionId)) ?? 0,
        // Identity of THIS link, so a delete severs exactly one connection.
        linkId: Number(c.linkId),
        scope: c.scope === 'gallery' ? 'gallery' : 'file',
        galleryImageId: c.galleryImageId === null ? null : Number(c.galleryImageId),
      })),
    }))

    // Global stats for the tab header
    const statsResult = await db.execute(sql`
      SELECT
        COUNT(*)::int AS total_captions,
        COUNT(*) FILTER (WHERE provenance = 'ai')::int AS ai_captions,
        COUNT(*) FILTER (WHERE provenance = 'manual')::int AS manual_captions
      FROM bre_captions
    `)
    const stats = (statsResult as any).rows?.[0] || {}

    return {
      captions,
      total,
      limit,
      offset,
      stats: {
        totalCaptions: Number(stats.total_captions ?? 0),
        aiCaptions: Number(stats.ai_captions ?? 0),
        manualCaptions: Number(stats.manual_captions ?? 0),
      },
    }
  } catch (error: any) {
    console.error('[captions-list] Error:', error)
    throw createError({
      statusCode: 500,
      statusMessage: `Failed to fetch captions: ${error.message}`,
    })
  }
})