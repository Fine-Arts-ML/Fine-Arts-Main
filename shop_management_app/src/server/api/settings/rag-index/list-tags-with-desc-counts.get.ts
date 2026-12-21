/**
 * List Tags with Description Counts API
 * Returns all tags with file counts and description counts for the list view.
 */

import { Pool } from 'pg'

interface TagWithDescCounts {
  id: number
  name: string
  num_files: number
  files_with_descriptions: number
}

export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const search = (query.search as string) || ''
  const filterDesc = (query.filter_desc as string) || '' // 'has' | 'none'
  const sortBy = (query.sort_by as string) || 'name'
  const sortOrder = (query.sort_order as string) || 'asc'
  const limit = Math.min(parseInt(query.limit as string) || 100, 500)
  const offset = parseInt(query.offset as string) || 0

  const dbHost = process.env.DB_HOST || 'localhost'
  const dbPort = Number(process.env.DB_PORT) || 5432
  const dbName = process.env.DB_NAME || 'nextpsql'
  const dbUser = process.env.DB_USER || 'nextuser'
  const dbPassword = process.env.DB_PASSWORD || ''

  const pool = new Pool({
    host: dbHost,
    port: dbPort,
    database: dbName,
    user: dbUser,
    password: dbPassword,
  })

  try {
    // Build WHERE clause dynamically
    const whereConditions: string[] = []
    const params: any[] = []
    let paramIndex = 1

    if (search) {
      whereConditions.push(`s.name ILIKE $${paramIndex}`)
      params.push(`%${search}%`)
      paramIndex++
    }

    // Per-tag aggregates reused by both the count and the page query.
    const numFilesExpr = `COUNT(DISTINCT m.objectid::text)`
    const filesWithDescExpr = `COUNT(DISTINCT CASE WHEN d.file_id IS NOT NULL THEN m.objectid::text END)`

    /**
     * HAVING clause. Two conditions used to be split across SQL and JavaScript:
     *   - "at least one file" lived in SQL
     *   - the description filter was applied in JS AFTER pagination
     *
     * Doing the description filter after LIMIT/OFFSET broke paging in two ways:
     *   1. Pages came back short or empty even though matching rows existed
     *      further on, so "Load more" had nothing left to fetch.
     *   2. `total` never equalled the number of rows the filter actually kept, so
     *      the client could not tell when the list was exhausted.
     * Both filters now live here, so count and page agree by construction.
     */
    const havingConditions: string[] = [`${numFilesExpr} >= 1`]
    if (filterDesc === 'has') {
      havingConditions.push(`${filesWithDescExpr} > 0`)
    } else if (filterDesc === 'none') {
      havingConditions.push(`${filesWithDescExpr} = 0`)
    }
    const havingClause = `HAVING ${havingConditions.join(' AND ')}`

    const fromClause = `
      FROM oc_systemtag s
      LEFT JOIN oc_systemtag_object_mapping m ON s.id = m.systemtagid
      LEFT JOIN bre_descriptions d ON m.objectid::text = d.file_id
    `

    const whereClause = whereConditions.length > 0 ? `WHERE ${whereConditions.join(' AND ')}` : ''

    // Total count first. Counts the SAME filtered set the page query returns, which
    // is what lets the client detect exhaustion (items.length < total).
    const countQuery = `
      SELECT COUNT(*)::int AS count FROM (
        SELECT s.id
        ${fromClause}
        ${whereClause}
        GROUP BY s.id, s.name
        ${havingClause}
      ) filtered_tags
    `
    const countResult = await pool.query(countQuery, params)
    const total = parseInt(countResult.rows[0].count)

    // Build base query
    let tagsQuery = `
      SELECT
        s.id,
        s.name,
        ${numFilesExpr}::int AS num_files,
        ${filesWithDescExpr}::int AS files_with_descriptions
      ${fromClause}
      ${whereClause}
      GROUP BY s.id, s.name
      ${havingClause}
    `

    // Add ordering
    if (sortBy === 'name') {
      tagsQuery += ` ORDER BY s.name ${sortOrder === 'desc' ? 'DESC' : 'ASC'}`
    } else if (sortBy === 'num_files') {
      tagsQuery += ` ORDER BY num_files ${sortOrder === 'desc' ? 'DESC' : 'ASC'}`
    }

    // Add pagination
    tagsQuery += ` LIMIT $${paramIndex}`
    params.push(limit)
    paramIndex++
    tagsQuery += ` OFFSET $${paramIndex}`
    params.push(offset)
    paramIndex++

    const result = await pool.query(tagsQuery, params)
    
    // No post-filtering here: the description filter is applied in the HAVING
    // clause above, so rows already match. Filtering again in JS would drop rows
    // the server had correctly counted into `total`.
    const tags: TagWithDescCounts[] = result.rows.map(row => ({
      id: parseInt(row.id),
      name: row.name,
      num_files: parseInt(row.num_files),
      files_with_descriptions: parseInt(row.files_with_descriptions),
    }))

    return {
      tags,
      total,
      limit,
      offset,
    }
  } catch (error: any) {
    console.error('[list-tags-with-desc-counts] Error:', error)
    throw createError({
      statusCode: 500,
      statusMessage: `Failed to fetch tags: ${error.message}`,
    })
  } finally {
    await pool.end()
  }
})
