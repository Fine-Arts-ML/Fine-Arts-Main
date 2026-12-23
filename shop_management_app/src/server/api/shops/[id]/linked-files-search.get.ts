/**
 * Linked files for one shop — the /linked-files table.
 *
 * SOURCE OF TRUTH (changed 2026-12-22)
 * Filename and preview URL used to come from bre_advance_index, a stale copy of
 * Nextcloud metadata with no writer in this codebase. They now come from
 * oc_filecache.
 *
 * bre_file_junction REMAINS the primary filter: it is the source of truth for which
 * files are linked to which shop/account, and that is unchanged. Only the metadata
 * lookup moved.
 *
 * The junction join no longer needs a ::text cast. bre_file_junction.file_id is
 * text and oc_filecache.fileid is bigint, so the cast moved to the filecache side —
 * casting the junction side instead would raise "operator does not exist:
 * bigint = text".
 */

import { db } from '~/lib/db'
import { sql } from 'drizzle-orm'
import { buildPreviewUrl } from '~/server/utils/preview'

export default defineEventHandler(async (event) => {
  try {
    const id = getRouterParam(event, 'id')
    const query = getQuery(event).query as string | undefined
    const accountId = getQuery(event).accountId as string | undefined
    const limit = parseInt(getQuery(event).limit as string || '15', 10)
    const offset = parseInt(getQuery(event).offset as string || '0', 10)
    const previewSize = parseInt(getQuery(event).previewSize as string || '64', 10)
    const publishedFilter = getQuery(event).published as string | undefined

    if (!id) {
      throw createError({
        statusCode: 400,
        statusMessage: 'Shop ID is required',
      })
    }

    const shopId = parseInt(id, 10)
    if (isNaN(shopId)) {
      throw createError({
        statusCode: 400,
        statusMessage: 'Invalid shop ID',
      })
    }

    console.log(`[linked-files-search] shopId=${shopId}, accountId=${accountId}, query=${query}, limit=${limit}, offset=${offset}, publishedFilter=${publishedFilter}`)

    const searchQuery = query ? `%${query.trim()}%` : null
    const hasSearchQuery = !!query && query.trim().length > 0

    /**
     * Optional filters, composed as Drizzle `sql` fragments.
     *
     * Every user value is a BOUND PARAMETER — nothing is interpolated into the SQL
     * string. The WHERE fragment is assembled from these, so the placeholders Drizzle
     * emits always line up with the values it sends.
     *
     * This replaced a hand-rolled `$1..$n` string that was passed through `sql.raw()`.
     * `sql.raw()` marks the text as already-complete SQL with NO parameters, so the
     * `$1` markers reached Postgres literally and every request failed with
     * "there is no parameter $1" — the /linked-files table could never load.
     */
    const whereFragments = [sql`fj.shop_id = ${shopId}`]

    if (accountId) {
      const accountNumId = parseInt(accountId, 10)
      if (isNaN(accountNumId)) {
        throw createError({
          statusCode: 400,
          statusMessage: 'Invalid account ID',
        })
      }
      whereFragments.push(sql`fj.account_id = ${accountNumId}`)
    }

    if (publishedFilter === 'true') {
      whereFragments.push(sql`fj.published = ${true}`)
    } else if (publishedFilter === 'false') {
      // Matches both false AND NULL (a junction row with no published flag set).
      // No parameter needed, so no placeholder is emitted.
      whereFragments.push(sql`fj.published IS NOT ${true}`)
    }

    if (hasSearchQuery && searchQuery) {
      // Two SEPARATE values, not one used in both positions.
      //
      // Passing the same value twice makes Drizzle emit a single placeholder that is
      // then referenced twice, and Postgres rejects it with
      // "syntax error at or near $n". Found by testing every filter combination
      // against the live DB before shipping.
      const namePattern = searchQuery
      const displayPattern = searchQuery
      whereFragments.push(
        sql`(fc.name ILIKE ${namePattern} OR dn.display_name ILIKE ${displayPattern})`
      )
    }

    const whereClause = sql.join(whereFragments, sql` AND `)

    // bre_file_junction is the primary filter; oc_filecache supplies the metadata.
    // Aggregates all account names per file using a subquery.
    // Returns published status from bre_file_junction using BOOL_OR (boolean OR aggregate).
    //
    // NOTE: no folder-scope clause is applied here, deliberately. A file that is
    // linked to a shop was linked by an operator from the file browser, which is
    // itself scoped — so re-filtering would silently hide linked files whose
    // folder has since been removed from the Browse configuration. The junction
    // is the authority on this surface.
    //
    // Built as a Drizzle `sql` template so every ${} becomes a real bound parameter.
    // LIMIT/OFFSET are bound too: Postgres accepts parameters there, and binding them
    // keeps the whole statement parameterised rather than half of it.
    const query_ = sql`
      SELECT
        fc.fileid::text AS "fileId",
        fc.name AS "filename",
        BOOL_OR(fj.published) AS "published",
        (ARRAY_AGG(DISTINCT dn.display_name) FILTER (WHERE dn.display_name IS NOT NULL)) AS "allDisplayNames",
        (ARRAY_AGG(DISTINCT fj.account_id)) AS "accountIds",
        (
          SELECT ARRAY_AGG(DISTINCT sa2.account_name ORDER BY sa2.account_name)
          FROM bre_file_junction fj2
          JOIN bre_shop_account sa2 ON fj2.account_id = sa2.account_id
          WHERE fj2.file_id = fc.fileid::text AND fj2.shop_id = ${shopId}
        ) AS "accountNames"
      FROM oc_filecache fc
      INNER JOIN bre_file_junction fj ON fc.fileid::text = fj.file_id
      INNER JOIN bre_shop_account sa ON fj.account_id = sa.account_id
      LEFT JOIN bre_display_name_index dni ON fc.fileid::text = dni.file_id
      LEFT JOIN bre_display_names dn ON dni.display_name_id = dn.display_name_id
      WHERE ${whereClause}
      GROUP BY fc.fileid, fc.name
      ORDER BY fc.fileid
      LIMIT ${limit} OFFSET ${offset}
    `

    const result = await db.execute(query_)
    const rows = (result as any).rows || []

    // Preview URLs are derived from the file id — oc_filecache has no preview_url column.
    return rows.map((row: any) => ({
      ...row,
      previewUrl: buildPreviewUrl(row.fileId, previewSize),
    }))
  } catch (error: any) {
    console.error('[linked-files-search] Error:', error)
    if (error.statusCode) throw error
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to fetch linked files',
      data: error.message,
    })
  }
})
