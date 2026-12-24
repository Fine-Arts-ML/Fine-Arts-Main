/**
 * File Browser Tree API — ONE request for the whole tree, where the tree used
 * to make one request per directory (71 round-trips, each opening its own
 * `new Pool()`). The tree stays COMPLETE on purpose: the coverage filter must
 * see into collapsed folders.
 *
 * ⚠️ The three file-id columns are NOT the same type and the casts are load
 *    bearing (bigint vs varchar — dropping one raises
 *    `operator does not exist: bigint = text`). The scope clause FAILS CLOSED.
 *
 * Full narrative: §10.6 of plans/APP-DOCUMENTATION-AND-FINDINGS.md.
 */

import { db } from '~/lib/db'
import { sql } from 'drizzle-orm'
import { buildFileBrowserScopeClause } from '~/server/utils/indexFolderScope'
import { requireOperator } from '~/server/utils/requireRole'
import type { Viewer } from '~/server/utils/guestScope'

export interface TreeFileRow {
  fileid: number
  name: string
  /** Internal oc_filecache path, e.g. 'files/Bre/Artwork/folder/pic.jpg' */
  path: string
  /** Parent folder fileid — lets the client build the hierarchy in one pass */
  parent: number
  size: number
  /** Nextcloud stores epoch SECONDS; the tree renders milliseconds */
  mtime: number
  mimeType: string
  hasTags: boolean
  hasCaption: boolean
  hasDescription: boolean
}

export default defineEventHandler(async (event) => {
  requireOperator(event.context.user as Viewer | null | undefined)

  try {
    const scopeClause = await buildFileBrowserScopeClause()
    if (!scopeClause) {
      console.warn('[TREE] No folders configured in App Settings -> Browse; returning 0 rows')
      return { files: [], total: 0 }
    }

    const result = await db.execute(sql`
      SELECT
        fc.fileid,
        fc.name,
        fc.path,
        fc.parent,
        fc.size,
        fc.mtime,
        (SELECT m2.mimetype FROM oc_mimetypes m2 WHERE m2.id = fc.mimetype) AS mime_type,
        EXISTS (
          SELECT 1 FROM oc_systemtag_object_mapping m
          WHERE m.objectid::text = fc.fileid::text
            AND m.objecttype = 'files'
        ) AS has_tags,
        EXISTS (
          SELECT 1 FROM bre_gallery_image_captions g
          WHERE g.file_id = fc.fileid
        ) AS has_caption,
        EXISTS (
          SELECT 1 FROM bre_descriptions d
          WHERE d.file_id = fc.fileid::text
        ) AS has_description
      FROM oc_filecache fc
      WHERE ${scopeClause}
      ORDER BY fc.path ASC
    `)

    const rows = ((result as any).rows || []).map((row: any) => ({
      fileid: Number(row.fileid),
      name: row.name || 'Unknown',
      path: row.path || '',
      parent: Number(row.parent),
      size: Number(row.size) || 0,
      mtime: (Number(row.mtime) || 0) * 1000,
      mimeType: row.mime_type || '',
      hasTags: row.has_tags === true,
      hasCaption: row.has_caption === true,
      hasDescription: row.has_description === true,
    }))

    return { files: rows, total: rows.length }
  } catch (error: any) {
    console.error('[TREE] Failed to load file tree:', error)
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to load file tree',
      data: error?.message || String(error),
    })
  }
})