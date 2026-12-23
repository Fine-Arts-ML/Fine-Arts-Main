/**
 * File Browser Tree API
 *
 * ONE request for the whole tree, where the tree used to make one request per
 * directory.
 *
 * WHY
 * ---
 * FileBrowserTree used to walk the tree recursively on mount: `preloadChildren()`
 * called /api/settings/rag-index/list-files once per directory, and
 * `toggleExpand()` did the same for every descendant. On this instance that is
 * 71 HTTP round-trips before the operator has clicked anything, and each
 * request opened its own `new Pool()` (see APP-DOCUMENTATION-AND-FINDINGS §8.3).
 *
 * The tree needs to be COMPLETE, not lazy: the coverage filter has to be able to
 * see into collapsed folders, because captions and descriptions are sparse today
 * only because the annotation pipeline has not filled them in yet. A filter that
 * could only search expanded folders would be worse than no filter once the
 * corpus is annotated. So completeness stays — the transport stops being 71 calls.
 *
 * WHAT IT RETURNS
 * ---------------
 * Flat rows, one per picture in scope, each carrying:
 *   - the folder hierarchy (via `path`, which the client assembles)
 *   - the three coverage booleans the indicator draws
 *
 * Measured on the live database: 1,572 rows with all three coverage lookups
 * resolve in ~11ms. The 71 requests it replaces cost more in round-trips alone.
 *
 * COVERAGE
 * --------
 * Three EXISTS subqueries, all against tables in the SAME database as
 * oc_filecache, so this is one connection and no cross-database join:
 *
 *   tags         oc_systemtag_object_mapping (objecttype='files')
 *   caption      bre_gallery_image_captions.file_id
 *   description  bre_descriptions.file_id
 *
 * ⚠️ The three file-id columns are NOT the same type, and the casts are load
 *    bearing:
 *      oc_filecache.fileid                  bigint
 *      bre_gallery_image_captions.file_id   bigint   — direct comparison
 *      bre_descriptions.file_id             varchar  — needs ::text
 *      oc_systemtag_object_mapping.objectid varchar  — needs ::text
 *    Comparing a bigint to a text column raises
 *    `operator does not exist: bigint = text`. Never drop a cast here.
 *
 * SCOPE
 * -----
 * buildFileBrowserScopeClause() FAILS CLOSED: with no folders configured under
 * App Settings → Browse it returns null and this endpoint returns an empty tree
 * rather than every image in the instance.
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
  // Guard FIRST, before any work is done. A handler that never reads
  // event.context.user is reachable by any authenticated guest.
  requireOperator(event.context.user as Viewer | null | undefined)

  // Wrapped so a failure reports WHAT failed. An unguarded throw becomes a bare
  // 500 with no message, and the client can only show "Server Error" — which is
  // how this endpoint's first failure had to be chased down by hand.
  try {
    // Fail closed: no configured folders means nothing to show.
    const scopeClause = await buildFileBrowserScopeClause()
    if (!scopeClause) {
      console.warn('[TREE] No folders configured in App Settings -> Browse; returning 0 rows')
      return { files: [], total: 0 }
    }

    // NOTE: oc_filecache IS aliased as `fc` here, and the alias is REQUIRED.
    //
    // buildFileBrowserScopeClause() emits UNQUALIFIED sql.identifier() fragments
    // ("path", "storage", "mimetype", "name"). Postgres resolves those against
    // whichever table in the FROM has the column — so the moment a second table
    // carrying a `mimetype` column joins in (oc_mimetypes, for the mime type), an
    // unaliased FROM makes the reference ambiguous:
    //     column reference "mimetype" is ambiguous
    //
    // This is the OPPOSITE rule to files-with-tags.get.ts, which builds its
    // clause from drizzle column objects (always fully qualified) and therefore
    // must NOT alias. Do not copy that comment across — the two clauses have
    // different requirements. browse-all.get.ts follows this file's rule.
    /**
     * The mime type is resolved to its STRING via a subquery rather than by
     * selecting fc.mimetype directly: that column holds the numeric
     * oc_mimetypes.id (e.g. 4), not 'image/jpeg'. The subquery is the same one
     * the scope clause already runs, and it keeps the FROM join-free so the
     * unqualified identifiers inside the scope clause stay unambiguous.
     *
     * ⚠️ This note is a JSDoc comment ABOVE the template literal, not a SQL
     *    `--` comment inside it. A `${...}` written inside an sql`` template is
     *    a real substitution: putting one in a `--` comment injects the fragment
     *    into the comment, which runs to the end of the line and leaves the rest
     *    of the statement unterminated — Postgres then reports
     *    `syntax error at or near ")"`. Keep prose about placeholders out of the
     *    literal itself.
     */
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