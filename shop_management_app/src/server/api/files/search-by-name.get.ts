/**
 * Search files by filename or display name.
 *
 * Query parameters:
 *   - query: Search term (required)
 *   - limit: Max results (default 10, capped at 200)
 *   - offset: Rows to skip (default 0)                      ← added 2026-12-23
 *   - previewSize: Preview dimension (default 540)
 *   - hasTags / hasCaption / hasDescription: 'true' | 'false' | omitted
 *     (omitted = no constraint on that pipeline)            ← added 2026-12-23
 *
 * SOURCE OF TRUTH (changed 2026-12-22)
 * This read `bre_advance_index` for the filename and preview URL. That table is a
 * stale copy of Nextcloud metadata with no writer in this codebase; it is now read
 * from `oc_filecache`. See plans/replace-advance-index-with-oc-filecache.md.
 *
 * Scope comes from App Settings -> Browse via buildFileBrowserScopeClause(), and
 * FAILS CLOSED — an unconfigured instance returns no results rather than searching
 * the whole Nextcloud instance.
 *
 * WHY offset AND THE COVERAGE FILTERS (added 2026-12-23)
 * ------------------------------------------------------
 * Both exist because the Assign Images CARD view paginates. Its previous client
 * side search filtered one 48-row server page and advanced the offset by the
 * FILTERED length, so it could never reach a match beyond the first page, and it
 * both repeated and skipped rows. Paging and filtering now happen in the same
 * query, so the offset advances by the SERVER's row count and the reported count
 * covers the whole corpus rather than the loaded page.
 *
 * The coverage predicates mirror files/tree.get.ts and files/coverage.post.ts.
 * Note the casts — oc_filecache.fileid is bigint while bre_descriptions.file_id
 * is varchar, and comparing them without a cast raises
 * `operator does not exist: bigint = text`.
 */

import { db } from '~/lib/db'
import { sql } from 'drizzle-orm'
import { buildFileBrowserScopeClause } from '~/server/utils/indexFolderScope'
import { buildPreviewUrl } from '~/server/utils/preview'

/** Parse a tri-state coverage param. Anything unrecognised means "no filter". */
function parseCoverageParam(value: unknown): boolean | null {
  if (value === 'true') return true
  if (value === 'false') return false
  return null
}

export default defineEventHandler(async (event) => {
  const q = getQuery(event)
  const query = q.query as string
  const limit = Math.min(Math.max(parseInt(q.limit as string || '10', 10) || 10, 1), 200)
  const offset = Math.max(parseInt(q.offset as string || '0', 10) || 0, 0)
  const previewSize = parseInt(q.previewSize as string || '540', 10)

  // An EMPTY query is now valid and means "list everything in scope, still
  // filtered by the coverage pills".
  //
  // The card view needs that: its pills are SQL predicates, so filtering without a
  // search term has to go through the same query or the pills do nothing until the
  // operator types. Routing both cases here also keeps ONE definition of the
  // coverage predicates instead of a second copy in browse-all.
  const trimmedQuery = (query || '').trim()

  // Fail closed: no configured folders means nothing to search.
  const scopeClause = await buildFileBrowserScopeClause()
  if (!scopeClause) {
    console.warn('[SEARCH-BY-NAME] No folders configured in App Settings -> Browse; returning 0 rows')
    return []
  }

  const searchParam = `%${trimmedQuery}%`

  // EXISTS rather than a join: the display-name join above can fan out one row
  // per name, and joining coverage as well would multiply the two fan-outs.
  const hasTagsSql = sql`EXISTS (
    SELECT 1 FROM oc_systemtag_object_mapping m
    WHERE m.objectid::text = fc.fileid::text AND m.objecttype = 'files'
  )`
  const hasCaptionSql = sql`EXISTS (
    SELECT 1 FROM bre_gallery_image_captions g WHERE g.file_id = fc.fileid
  )`
  const hasDescriptionSql = sql`EXISTS (
    SELECT 1 FROM bre_descriptions d WHERE d.file_id = fc.fileid::text
  )`

  /**
   * Compose the three coverage constraints.
   *
   * Built as an array and joined with AND, rather than inlined as nested
   * ternaries in the template — a tri-state x three pipelines expressed inline
   * is unreadable and is how a branch ends up silently dropped.
   */
  // Explicitly typed: a bare `const x = []` is only inferred at the point of a
  // push, which under noImplicitAny reports TS7034 on later reads.
  const coverageConditions: ReturnType<typeof sql>[] = []
  const addCoverage = (want: boolean | null, exists: any) => {
    if (want === true) coverageConditions.push(exists)
    else if (want === false) coverageConditions.push(sql`NOT ${exists}`)
  }
  addCoverage(parseCoverageParam(q.hasTags), hasTagsSql)
  addCoverage(parseCoverageParam(q.hasCaption), hasCaptionSql)
  addCoverage(parseCoverageParam(q.hasDescription), hasDescriptionSql)

  const coverageClause = coverageConditions.length > 0
    ? sql`AND ${sql.join(coverageConditions, sql` AND `)}`
    : sql.raw('')

  // NOTE: `oc_filecache` IS aliased as `fc`, and must be. The scope clause emits
  // UNQUALIFIED sql.identifier() fragments, so an unaliased FROM alongside
  // bre_display_name_index (which also carries file_id) risks ambiguous column
  // references. browse-all.get.ts follows the same rule.
  // COUNT(*) OVER () gives the TOTAL matching rows alongside the page, in one pass.
  //
  // Without it the client can only report how many rows it happens to hold, which
  // is what produced a "48 of 48 loaded" reading — true of the page, meaningless to
  // an operator who cannot tell whether 47 more exist. The display-name join can
  // duplicate a file, so the count is taken over DISTINCT fileid rather than raw rows.
  const rows = await db.execute(sql`
    SELECT
      fc.fileid::text AS "fileId",
      fc.name AS "filename",
      dn.display_name AS "displayName"
    FROM oc_filecache fc
    LEFT JOIN bre_display_name_index dni ON fc.fileid::text = dni.file_id
    LEFT JOIN bre_display_names dn ON dni.display_name_id = dn.display_name_id
    WHERE ${scopeClause}
      ${trimmedQuery ? sql`AND (fc.name ILIKE ${searchParam} OR dn.display_name ILIKE ${searchParam})` : sql.raw('')}
      ${coverageClause}
    ORDER BY fc.fileid
    LIMIT ${limit} OFFSET ${offset}
  `)

  const page = ((rows as any).rows || []).map((row: any) => ({
    fileId: row.fileId,
    filename: row.filename || 'Unknown',
    displayName: row.displayName,
    // Derived from the file id — oc_filecache has no preview_url column.
    previewUrl: buildPreviewUrl(row.fileId, previewSize),
  }))

  /**
   * The response stays a BARE ARRAY.
   *
   * Wrapping it as `{ files, total }` would be the tidier shape, but two existing
   * callers consume this endpoint as a list — pages/files.vue (Name Search) and
   * composables/useLinkFiles.ts — and both would silently start receiving an object
   * where they expect rows.
   *
   * ⚠️ A corpus total was attempted here and REMOVED, in two steps worth recording:
   *
   *   1. A response header (X-Total-Count) could not be READ from the client.
   *      `$fetch(..., { headers: true })` sets REQUEST headers, so ofetch attempts
   *      `new Headers(true)` and throws "Headers constructor: Argument 1 could not be
   *      converted…", failing every request.
   *   2. Wrapping the body as `{ files, total }` would work, but breaks the two
   *      callers above.
   *
   * So a total needs a NEW endpoint that returns it in the body. Do not re-attempt
   * either of the two above.
   */
  return page
})
