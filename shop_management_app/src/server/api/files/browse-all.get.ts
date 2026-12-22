/**
 * Paginated endpoint to fetch all files for the "Browse All" view.
 *
 * Query parameters:
 *   - limit: Number of files per page (default: 48)
 *   - offset: Number of files to skip (default: 0)
 *   - sortBy: Sort field - 'fileid' or 'name' (default: 'fileid')
 *   - sortOrder: Sort order - 'asc' or 'desc' (default: 'asc')
 *
 * SOURCE OF TRUTH (changed 2026-12-22)
 * This read `bre_advance_index`, a denormalised copy of Nextcloud file metadata
 * written by the old Python/Streamlit version of this app. Nothing in the current
 * codebase wrote to it, and it had no primary key and no indexes — so it was both
 * stale and slower than the table it copied. It is now read from `oc_filecache`,
 * which Nextcloud maintains automatically.
 *
 * Scope comes from App Settings -> Browse via buildFileBrowserScopeClause().
 * That clause FAILS CLOSED: with no folders configured it returns null and this
 * endpoint returns zero rows rather than every image in the instance. See
 * plans/replace-advance-index-with-oc-filecache.md.
 */

import { db } from '~/lib/db'
import { sql } from 'drizzle-orm'
import { buildFileBrowserScopeClause } from '~/server/utils/indexFolderScope'
import { buildPreviewUrl } from '~/server/utils/preview'

export default defineEventHandler(async (event) => {
  try {
    const limit = parseInt(getQuery(event).limit as string || '48', 10)
    const offset = parseInt(getQuery(event).offset as string || '0', 10)
    const sortBy = getQuery(event).sortBy as string || 'fileid'
    const sortOrder = (getQuery(event).sortOrder as string) || 'asc'

    // Validate sortBy against whitelist
    const validSortBy: string[] = ['fileid', 'name']
    if (!validSortBy.includes(sortBy)) {
      throw createError({
        statusCode: 400,
        statusMessage: `Invalid sortBy parameter. Must be one of: ${validSortBy.join(', ')}`,
      })
    }

    // Validate sortOrder against whitelist
    const validSortOrder: string[] = ['asc', 'desc']
    if (!validSortOrder.includes(sortOrder)) {
      throw createError({
        statusCode: 400,
        statusMessage: `Invalid sortOrder parameter. Must be one of: ${validSortOrder.join(', ')}`,
      })
    }

    // Fail closed: no configured folders means nothing to browse.
    //
    // buildFileBrowserScopeClause() returns null when App Settings -> Browse has
    // no folders. Ignoring that would expose every image in the instance,
    // including Nextcloud's own appdata_* avatars.
    const scopeClause = await buildFileBrowserScopeClause()
    if (!scopeClause) {
      console.warn('[BROWSE-ALL] No folders configured in App Settings -> Browse; returning 0 rows')
      return []
    }

    // Whitelisted values only, so interpolation here is safe.
    const orderDirection = sortOrder === 'desc' ? 'DESC' : 'ASC'
    const orderColumn = sortBy === 'name' ? 'name' : 'fileid'

    // NOTE: oc_filecache is deliberately aliased as `fc`. buildFileBrowserScopeClause()
    // emits UNQUALIFIED sql.identifier() fragments ("path", "storage", "mimetype",
    // "name"), so unlike files-with-tags.get.ts — which builds its clause from drizzle
    // column objects and therefore must stay unaliased — this endpoint can alias safely.
    // The alias is required here to disambiguate the join-free SELECT from the
    // oc_mimetypes subquery inside the scope clause.
    const result = await db.execute(sql`
      SELECT
        fc.fileid::text AS "fileId",
        fc.name AS "filename",
        fc.path AS "filePath"
      FROM oc_filecache fc
      WHERE ${scopeClause}
      ORDER BY fc.${sql.raw(orderColumn)} ${sql.raw(orderDirection)}, fc.fileid ASC
      LIMIT ${limit} OFFSET ${offset}
    `)

    const rows = ((result as any).rows || []).map((row: any) => ({
      fileId: row.fileId,
      filename: row.filename || 'Unknown',
      // Derived, not stored: oc_filecache has no preview_url column. The proxy
      // returns 404 for files with no cached preview and the UI falls back.
      previewUrl: buildPreviewUrl(row.fileId, 540),
    }))

    if (rows.length > 0 && rows.length < limit) {
      console.log(`[BROWSE-ALL] Last page: returned ${rows.length} of limit ${limit}`)
    }

    return rows
  } catch (error: any) {
    if (error.statusCode) throw error
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to fetch files',
      data: error.message,
    })
  }
})
