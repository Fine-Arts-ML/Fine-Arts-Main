/**
 * Search files by filename or display name.
 *
 * Query parameters:
 *   - query: Search term (required)
 *   - limit: Max results (default: 10)
 *   - previewSize: Preview dimension (default: 540)
 *
 * SOURCE OF TRUTH (changed 2026-12-22)
 * This read `bre_advance_index` for the filename and preview URL. That table is a
 * stale copy of Nextcloud metadata with no writer in this codebase; it is now read
 * from `oc_filecache`. See plans/replace-advance-index-with-oc-filecache.md.
 *
 * Scope comes from App Settings -> Browse via buildFileBrowserScopeClause(), and
 * FAILS CLOSED — an unconfigured instance returns no results rather than searching
 * the whole Nextcloud instance.
 */

import { db } from '~/lib/db'
import { sql } from 'drizzle-orm'
import { buildFileBrowserScopeClause } from '~/server/utils/indexFolderScope'
import { buildPreviewUrl } from '~/server/utils/preview'

export default defineEventHandler(async (event) => {
  const query = getQuery(event).query as string
  const limit = parseInt(getQuery(event).limit as string || '10', 10)
  const previewSize = parseInt(getQuery(event).previewSize as string || '540', 10)

  if (!query || query.trim().length === 0) {
    throw createError({ statusCode: 400, statusMessage: 'Query is required' })
  }

  // Fail closed: no configured folders means nothing to search.
  const scopeClause = await buildFileBrowserScopeClause()
  if (!scopeClause) {
    console.warn('[SEARCH-BY-NAME] No folders configured in App Settings -> Browse; returning 0 rows')
    return []
  }

  const searchParam = `%${query.trim()}%`

  // NOTE: `oc_filecache` must NOT be aliased. The scope clause is built from
  // unqualified sql.identifier() fragments, but keeping the table unaliased avoids
  // any ambiguity with bre_display_name_index and matches the convention the other
  // list endpoints follow.
  const rows = await db.execute(sql`
    SELECT
      fc.fileid::text AS "fileId",
      fc.name AS "filename",
      dn.display_name AS "displayName"
    FROM oc_filecache fc
    LEFT JOIN bre_display_name_index dni ON fc.fileid::text = dni.file_id
    LEFT JOIN bre_display_names dn ON dni.display_name_id = dn.display_name_id
    WHERE ${scopeClause}
      AND (fc.name ILIKE ${searchParam} OR dn.display_name ILIKE ${searchParam})
    ORDER BY fc.fileid
    LIMIT ${limit}
  `)

  return ((rows as any).rows || []).map((row: any) => ({
    fileId: row.fileId,
    filename: row.filename || 'Unknown',
    displayName: row.displayName,
    // Derived from the file id — oc_filecache has no preview_url column.
    previewUrl: buildPreviewUrl(row.fileId, previewSize),
  }))
})
