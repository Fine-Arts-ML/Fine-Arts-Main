// Get distinct list of guests who have activity (likes, claims, annotations)
import { db } from '~/lib/db'
import { sql } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const user = event.context.user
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
  let galleryWhere = '1=1'
  if (galleryId > 0) {
    galleryWhere = `l.gallery_id = ${galleryId} OR c.gallery_id = ${galleryId} OR a.gallery_id = ${galleryId}`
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
      SELECT user_id FROM bre_likes WHERE ${galleryWhere}
      UNION ALL
      SELECT user_id FROM bre_claims WHERE ${galleryWhere}
      UNION ALL
      SELECT user_id FROM bre_annotations WHERE ${galleryWhere}
    ) sub
    JOIN bre_user_accounts ua ON ua.id = sub.user_id
    WHERE 1=1 ${searchWhere}
    GROUP BY sub.user_id
    ORDER BY COUNT(*) DESC
    LIMIT 100
  `))

  return rows.rows
})
