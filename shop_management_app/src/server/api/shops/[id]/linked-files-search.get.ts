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

    // Use raw SQL with parameterized query using bre_file_junction as the source of truth
    // Build params array: [shopId, accountId?, searchQuery?, publishedFilter?, limit, offset]
    const params: (string | number | boolean)[] = [shopId]
    let paramNum = 2

    let whereClauses = ['fj.shop_id = $1']

    if (accountId) {
      const accountNumId = parseInt(accountId, 10)
      if (isNaN(accountNumId)) {
        throw createError({
          statusCode: 400,
          statusMessage: 'Invalid account ID',
        })
      }
      whereClauses.push(`fj.account_id = $${paramNum}`)
      params.push(accountNumId)
      paramNum++
    }

    if (publishedFilter) {
      if (publishedFilter === 'true') {
        whereClauses.push(`fj.published = $${paramNum}::boolean`)
        params.push(true)
        paramNum++
      } else {
        // 'false' filter: match both false AND NULL values (no parameter needed)
        whereClauses.push(`fj.published IS NOT true`)
      }
    }

    if (hasSearchQuery && searchQuery) {
      whereClauses.push(`(fc.name ILIKE $${paramNum} OR dn.display_name ILIKE $${paramNum})`)
      params.push(searchQuery)
      paramNum++
    }

    // Add limit and offset params
    params.push(limit, offset)
    const limitOffsetClause = `LIMIT $${paramNum} OFFSET $${paramNum + 1}`

    const whereClause = whereClauses.join(' AND ')

    // bre_file_junction is the primary filter; oc_filecache supplies the metadata.
    // Aggregates all account names per file using a subquery.
    // Returns published status from bre_file_junction using BOOL_OR (boolean OR aggregate).
    //
    // NOTE: no folder-scope clause is applied here, deliberately. A file that is
    // linked to a shop was linked by an operator from the file browser, which is
    // itself scoped — so re-filtering would silently hide linked files whose
    // folder has since been removed from the Browse configuration. The junction
    // is the authority on this surface.
    const rawQuery = `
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
          WHERE fj2.file_id = fc.fileid::text AND fj2.shop_id = $1
        ) AS "accountNames"
      FROM oc_filecache fc
      INNER JOIN bre_file_junction fj ON fc.fileid::text = fj.file_id
      INNER JOIN bre_shop_account sa ON fj.account_id = sa.account_id
      LEFT JOIN bre_display_name_index dni ON fc.fileid::text = dni.file_id
      LEFT JOIN bre_display_names dn ON dni.display_name_id = dn.display_name_id
      WHERE ${whereClause}
      GROUP BY fc.fileid, fc.name
      ORDER BY fc.fileid
      ${limitOffsetClause}
    `

    console.log('[linked-files-search] Raw query:', rawQuery)
    console.log('[linked-files-search] Params:', params)

    const result = await db.execute(sql.raw(rawQuery), params as any[])
    const rows = (result as any).rows || []
    console.log(`[linked-files-search] Result count:`, rows.length)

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
