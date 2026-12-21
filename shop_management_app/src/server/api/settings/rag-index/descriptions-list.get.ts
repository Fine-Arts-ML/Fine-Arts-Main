/**
 * Descriptions List API
 * Returns paginated list of all descriptions with file info.
 * Used by the Descriptions tab in the sync page.
 */

import { Pool } from 'pg'
import { loadConfiguredFolderPrefixes } from '~/server/utils/indexFolderScope'

interface DescriptionEntry {
  id: number
  description: string
  pinned: boolean
  createdAt: string
}

interface DescriptionItem {
  file_id: string
  file_name: string
  preview_url: string
  descriptions: DescriptionEntry[]
}

export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const search = (query.search as string) || ''
  const filter = (query.filter as string) || 'all'
  const limit = Math.min(parseInt(query.limit as string) || 50, 200)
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
    // Tags and descriptions are independent systems — no tag mapping JOIN needed
    const whereConditions: string[] = []
    const params: any[] = []
    let paramIndex = 1

    if (search) {
      whereConditions.push('(fc.name ILIKE $' + paramIndex + ' OR EXISTS (SELECT 1 FROM bre_descriptions d2 WHERE d2.file_id = fc.fileid::text AND d2.description ILIKE $' + paramIndex + '))')
      params.push('%' + search + '%')
      paramIndex++
    }

    // NOTE: `filter` was previously read but never applied, so the "No Description"
    // option silently did nothing. It also could never have worked with the original
    // query, which anchors on bre_descriptions and therefore only ever returns files
    // that HAVE a description. The base set is now oc_filecache, with description
    // presence expressed as EXISTS / NOT EXISTS.
    if (filter === 'has') {
      whereConditions.push(`EXISTS (SELECT 1 FROM bre_descriptions d3 WHERE d3.file_id = fc.fileid::text)`)
    } else if (filter === 'none') {
      whereConditions.push(`NOT EXISTS (SELECT 1 FROM bre_descriptions d4 WHERE d4.file_id = fc.fileid::text)`)
    }

    // Pictures only: excludes folders, documents, dotfiles, and Nextcloud's
    // version-history / trash copies (which would otherwise appear as phantom files).
    whereConditions.push(`fc.name NOT LIKE '.%'`)
    whereConditions.push(`fc.path NOT LIKE 'files_versions/%'`)
    whereConditions.push(`fc.path NOT LIKE 'files_trashbin/%'`)
    whereConditions.push(`fc.mimetype IN (SELECT id FROM oc_mimetypes WHERE mimetype LIKE 'image/%')`)

    /**
     * RESTRICT TO THE ADMIN-CONFIGURED FOLDERS (App Settings -> Browse).
     *
     * This endpoint previously listed every image in the instance, so the grid was
     * filled with Nextcloud's internal avatars from appdata_<instance>/avatar/...
     * ("avatar.png", "avatar-dark.512.png", ...) which looked like leaked data.
     *
     * Verified before changing: no description exists outside the configured
     * folders, so this loses nothing real.
     *
     * Fails open (no path restriction) when nothing is configured, matching
     * files-with-tags and captions-list.
     */
    const configuredPrefixes = await loadConfiguredFolderPrefixes()
    if (configuredPrefixes.length > 0) {
      // Prefixes come from our own config table, but parameterise anyway so a path
      // containing a quote can never break out of the literal.
      // NOTE: each prefix consumes its OWN placeholder number, so paramIndex must
      // advance per prefix — reusing one index would bind every branch to the last
      // prefix and silently narrow the scope to a single folder.
      const scopePlaceholders = configuredPrefixes.map(p => {
        const ph = `$${paramIndex}`
        params.push(p + '/%')
        paramIndex++
        return ph
      })
      whereConditions.push(`(${scopePlaceholders.map(ph => `fc.path LIKE ${ph}`).join(' OR ')})`)
    }

    const whereClause = whereConditions.length > 0 ? 'WHERE ' + whereConditions.join(' AND ') : ''

    // Total count of distinct files matching the filter.
    // Anchored on oc_filecache so filter='none' can return files WITHOUT descriptions.
    const countQuery = `
      SELECT COUNT(DISTINCT fc.fileid)::int AS count
      FROM oc_filecache fc
      ${whereClause}
    `
    const countResult = await pool.query(countQuery, params)
    const total = parseInt(countResult.rows[0].count)

    // Get paginated files with their descriptions aggregated into an array
    // GROUP BY groups all descriptions for the same file into one row
    // LEFT JOIN from oc_filecache so files WITHOUT descriptions can be returned
    // (filter='none'). json_agg + FILTER yields an empty array for those rows
    // instead of dropping them.
    const descQuery = `
      SELECT
        fc.fileid::text AS file_id,
        fc.name AS file_name,
        json_agg(
          json_build_object(
            'id', d.id,
            'description', d.description,
            'pinned', d.pinned,
            'createdAt', TO_CHAR(d.created_at, 'YYYY-MM-DD"T"HH24:MI:SS')
          )
          ORDER BY d.pinned DESC, d.created_at DESC
        ) FILTER (WHERE d.id IS NOT NULL) AS descriptions
      FROM oc_filecache fc
      LEFT JOIN bre_descriptions d ON d.file_id = fc.fileid::text
      ${whereClause}
      GROUP BY fc.fileid, fc.name
      ORDER BY MAX(d.created_at) DESC NULLS LAST, fc.name
      LIMIT $${paramIndex} OFFSET $${paramIndex + 1}
    `
    const descResult = await pool.query(descQuery, [...params, limit, offset])
    
    const descriptions: DescriptionItem[] = descResult.rows.map(row => ({
      file_id: row.file_id,
      file_name: row.file_name || 'Unknown',
      preview_url: '', // Set by frontend using NEXTCLOUD_URL
      descriptions: row.descriptions || [],
    }))

    return {
      descriptions,
      total,
      limit,
      offset,
    }
  } catch (error: any) {
    console.error('[descriptions-list] Error:', error)
    throw createError({
      statusCode: 500,
      statusMessage: `Failed to fetch descriptions: ${error.message}`,
    })
  } finally {
    await pool.end()
  }
})
