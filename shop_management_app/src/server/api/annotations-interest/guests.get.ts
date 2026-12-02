// Get distinct list of guests who have activity (likes, claims, annotations)
// Company-scoped: admin/user only, with optional company filtering
import { db } from '~/lib/db'
import { sql } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const user = event.context.user as { id: number; role: string } | null
  if (!user) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  // Reject guests - only admin/user can access this endpoint
  if (user.role === 'guest') {
    throw createError({ statusCode: 403, statusMessage: 'Guests cannot access this endpoint' })
  }

  const query = getQuery(event)
  const galleryId = query.galleryId ? parseInt(String(query.galleryId), 10) : 0
  const search = query.search ? String(query.search).replace(/'/g, "''") : ''

  // Build WHERE clause parts for the UNION subqueries
  // Build per-table WHERE clauses for the UNION subqueries
  let likesWhere = '1=1'
  let claimsWhere = '1=1'
  let annotationsWhere = '1=1'
  if (galleryId > 0) {
    likesWhere = `gallery_id = ${galleryId}`
    claimsWhere = `gallery_id = ${galleryId}`
    annotationsWhere = `gallery_id = ${galleryId}`
  }

  let searchWhere = ''
  if (search.length > 0) {
    searchWhere = ` AND (ua.nextcloud_uid ILIKE '%${search}%' OR ua.nextcloud_uid ILIKE '%${search}%')`
  }

  const rows = await db.execute(sql.raw(`
    SELECT
      sub.user_id AS "userId",
      COUNT(*)::integer AS "activityCount",
      MAX(ua.nextcloud_uid) AS "userName",
      MAX(ua.nextcloud_uid) AS "displayName"
    FROM (
      SELECT user_id FROM bre_likes WHERE ${likesWhere}
      UNION ALL
      SELECT user_id FROM bre_claims WHERE ${claimsWhere}
      UNION ALL
      SELECT user_id FROM bre_annotations WHERE ${annotationsWhere}
    ) sub
    JOIN bre_user_accounts ua ON ua.id = sub.user_id
    WHERE 1=1 ${searchWhere}
    GROUP BY sub.user_id
    ORDER BY COUNT(*) DESC
    LIMIT 100
  `))

  return rows.rows
})
